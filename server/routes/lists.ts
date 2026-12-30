import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { randomToken, rateLimit, requireUser } from "../auth.js";
import { config } from "../config.js";
import { db, type Item, type List, type Share } from "../db.js";
import { disconnect, publish, subscribe } from "../events.js";
import { removeUnusedImages, savedImages } from "../images.js";
import { AmazonImportError, fetchAmazonList, parseSavedAmazonList } from "../scraper/amazonList.js";
import { cacheImage, normalizeUrl, guessTitle, saveDataImage, ScrapeError, scrapeProduct } from "../scraper/index.js";
import { onlyIfHigher } from "../scraper/parse.js";

export const listsRouter = Router();

// ---------- serializers ----------

export function serializeItem(i: Item) {
  const first = db.prepare(
    "SELECT price_cents FROM price_history WHERE item_id = ? ORDER BY checked_at ASC LIMIT 1",
  ).get(i.id) as { price_cents: number } | undefined;
  // The store's own "was" price wins; otherwise a drop since the item was added still shows.
  const listPrice = onlyIfHigher(i.list_price_cents, i.price_cents);
  // Stores that convert prices for each visitor move by a cent or two every day with exchange
  // rates; only a drop of at least 2% counts as a real one.
  const dropped = first && i.price_cents != null && i.price_cents <= first.price_cents * 0.98 ? first.price_cents : null;
  return {
    id: i.id, listId: i.list_id, url: i.url, title: i.title, priceCents: i.price_cents, currency: i.currency,
    imageUrl: i.image_url, storeName: i.store_name, note: i.note, priority: i.priority, quantity: i.quantity,
    position: i.position, fetchStatus: i.fetch_status, createdAt: i.created_at, updatedAt: i.updated_at,
    /** What the card shows struck through: the store's regular price on a sale, or the price when added. */
    originalPriceCents: listPrice ?? dropped,
    onSale: listPrice != null,
    /** The regular price as stored, for the editor. */
    listPriceCents: i.list_price_cents,
    priceCheckedAt: i.price_checked_at,
  };
}
export type ItemDTO = ReturnType<typeof serializeItem>;

export const serializeList = (l: List) => ({
  id: l.id, title: l.title, description: l.description, emoji: l.emoji, createdAt: l.created_at, updatedAt: l.updated_at,
});

const serializeShare = (s: Share) => ({
  id: s.id, role: s.role, token: s.token, url: `${config.publicUrl}/s/${s.token}`, createdAt: s.created_at,
});

// ---------- helpers ----------

function ownedList(req: Request, res: Response): List | null {
  const list = db.prepare("SELECT * FROM lists WHERE id = ? AND owner_id = ?").get(req.params.id, req.user!.id) as List | undefined;
  if (!list) {
    res.status(404).json({ error: "List not found." });
    return null;
  }
  return list;
}

function ownedItem(req: Request, res: Response): Item | null {
  const item = db.prepare(
    "SELECT i.* FROM items i JOIN lists l ON l.id = i.list_id WHERE i.id = ? AND l.owner_id = ?",
  ).get(req.params.itemId, req.user!.id) as Item | undefined;
  if (!item) {
    res.status(404).json({ error: "Item not found." });
    return null;
  }
  return item;
}

const touchList = (listId: string) => db.prepare("UPDATE lists SET updated_at = ? WHERE id = ?").run(Date.now(), listId);
const getItem = (id: string) => db.prepare("SELECT * FROM items WHERE id = ?").get(id) as Item | undefined;

function emitItem(item: Item, event: "item.created" | "item.updated") {
  publish(item.list_id, event, serializeItem(item));
}

/** Fetches title/price/image for an item in the background and pushes the result live. */
// Link checks run a few at a time, so a burst of new items (from one person or many) queues up
// instead of opening hundreds of connections and browser tabs at once.
const MAX_CHECKS = 4;
let running = 0;
const waiting: (() => void)[] = [];
async function fewAtATime<T>(fn: () => Promise<T>): Promise<T> {
  // A finishing check hands its slot straight to the next one in line.
  if (running >= MAX_CHECKS) await new Promise<void>((r) => waiting.push(r));
  else running++;
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** Adds a price to the item's history when it differs from the last one recorded. */
function recordPrice(itemId: string, cents: number, at: number) {
  const last = db.prepare(
    "SELECT price_cents FROM price_history WHERE item_id = ? ORDER BY checked_at DESC LIMIT 1",
  ).get(itemId) as { price_cents: number } | undefined;
  if (last?.price_cents !== cents) {
    db.prepare("INSERT INTO price_history (item_id, price_cents, checked_at) VALUES (?, ?, ?)").run(itemId, cents, at);
  }
}

/**
 * Writes a freshly read price, regular ("was") price and currency, leaving alone any the owner typed in by hand.
 * When the store shows no regular price any more, the sale is over and the old one is cleared.
 */
function applyPrices(itemId: string, meta: { priceCents: number | null; listPriceCents: number | null; currency: string | null }, now: number) {
  if (meta.priceCents == null) {
    db.prepare("UPDATE items SET price_checked_at = ? WHERE id = ?").run(now, itemId);
    return;
  }
  db.prepare(
    `UPDATE items SET
       price_cents = CASE WHEN price_manual = 1 THEN price_cents ELSE ? END,
       currency = CASE WHEN price_manual = 1 THEN currency ELSE COALESCE(?, currency) END,
       list_price_cents = CASE WHEN list_price_manual = 1 THEN list_price_cents ELSE ? END,
       price_checked_at = ?
     WHERE id = ?`,
  ).run(meta.priceCents, meta.currency, meta.listPriceCents, now, itemId);
  const item = getItem(itemId);
  if (item && !item.price_manual) recordPrice(itemId, meta.priceCents, now);
}

/** Fetches title/price/image for an item and pushes the result live. `override` also replaces hand-typed prices. */
export async function enrichItem(itemId: string, { override = false } = {}) {
  const item = getItem(itemId);
  if (!item?.url) return;
  if (override) db.prepare("UPDATE items SET price_manual = 0, list_price_manual = 0 WHERE id = ?").run(itemId);
  try {
    const meta = await fewAtATime(() => scrapeProduct(item.url!, { fresh: override }));
    const image = meta.imageUrl ? (await cacheImage(meta.imageUrl)) ?? meta.imageUrl : null;
    const now = Date.now();
    const current = getItem(itemId);
    if (!current) return;
    // Don't overwrite fields the owner already edited by hand.
    db.prepare(
      `UPDATE items SET
         title = CASE WHEN title IN ('', ?, ?) THEN ? ELSE title END,
         image_url = COALESCE(?, image_url),
         store_name = COALESCE(store_name, ?),
         fetch_status = 'ok', updated_at = ?
       WHERE id = ?`,
    ).run(
      hostTitle(item.url), guessTitle(item.url) ?? "", meta.title ?? hostTitle(item.url),
      image, meta.storeName, now, itemId,
    );
    applyPrices(itemId, meta, now);
  } catch (err) {
    console.warn(`[swiftlist] couldn't read ${item.url}: ${(err as Error).message}`);
    const partial = err instanceof ScrapeError ? err.partial : { title: null, storeName: null };
    db.prepare(
      `UPDATE items SET fetch_status = 'failed',
         title = CASE WHEN title = '' OR title = ? THEN ? ELSE title END,
         store_name = COALESCE(store_name, ?), price_checked_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(hostTitle(item.url), partial.title ?? hostTitle(item.url), partial.storeName, Date.now(), Date.now(), itemId);
  }
  const updated = getItem(itemId);
  if (updated) emitItem(updated, "item.updated");
}

/** Reads just the current and regular price of an item again, and pushes a change live. */
export async function checkPrice(itemId: string): Promise<boolean> {
  const item = getItem(itemId);
  if (!item?.url) return false;
  const now = Date.now();
  try {
    const meta = await fewAtATime(() => scrapeProduct(item.url!, { fresh: true }));
    if (!getItem(itemId)) return false;
    applyPrices(itemId, meta, now);
  } catch (err) {
    // A store that is down today is tried again tomorrow; the item keeps its last known price.
    db.prepare("UPDATE items SET price_checked_at = ? WHERE id = ?").run(now, itemId);
    console.warn(`[swiftlist] daily price check couldn't read ${item.url}: ${(err as Error).message}`);
    return false;
  }
  const updated = getItem(itemId);
  if (!updated) return false;
  const changed = updated.price_cents !== item.price_cents || updated.list_price_cents !== item.list_price_cents
    || updated.currency !== item.currency;
  if (changed) {
    db.prepare("UPDATE items SET updated_at = ? WHERE id = ?").run(now, itemId);
    emitItem(getItem(itemId)!, "item.updated");
  }
  return changed;
}

const DAY = 24 * 3600_000;
/** Every price read before this moment is read again: the server's start, so each start refreshes all prices. */
let refreshBefore = Date.now();

/**
 * One round of the price check: items whose price was last read before the server started, or over a
 * day ago, oldest first, a small batch at a time with a pause between stores so shops are never flooded.
 */
export async function checkDuePrices({
  batch = config.priceCheck.perRound, gapMs = config.priceCheck.gapMs, now = Date.now(),
} = {}) {
  const cutoff = Math.max(now - DAY, refreshBefore);
  const due = db.prepare(
    `SELECT id FROM items
     WHERE url IS NOT NULL AND url != '' AND fetch_status = 'ok'
       AND (price_checked_at IS NULL OR price_checked_at < ?)
     ORDER BY price_checked_at IS NOT NULL, price_checked_at ASC
     LIMIT ?`,
  ).all(cutoff, batch) as { id: string }[];
  let changed = 0;
  for (const [n, { id }] of due.entries()) {
    if (n > 0 && gapMs) await new Promise((r) => setTimeout(r, gapMs));
    if (await checkPrice(id)) changed++;
  }
  return { checked: due.length, changed };
}

/** Works through everything that is due, batch after batch, one store at a time. */
export async function checkAllDuePrices(opts: Parameters<typeof checkDuePrices>[0] = {}) {
  const gapMs = opts.gapMs ?? config.priceCheck.gapMs;
  let checked = 0;
  let changed = 0;
  for (;;) {
    const r = await checkDuePrices(opts);
    checked += r.checked;
    changed += r.changed;
    if (r.checked < (opts.batch ?? config.priceCheck.perRound)) break;
    if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
  }
  if (checked) console.log(`[swiftlist] price check: ${checked} item(s) checked, ${changed} changed`);
  return { checked, changed };
}

let priceTimer: NodeJS.Timeout | null = null;
let priceRunning = false;
/**
 * Starts the price check. Right after the server starts, every item's price is read again;
 * after that, a round every few minutes picks up whatever hasn't been read for a day.
 */
export function startDailyPriceCheck() {
  if (!config.priceCheck.enabled || priceTimer) return;
  refreshBefore = Date.now();
  const round = async () => {
    if (priceRunning) return;
    priceRunning = true;
    try {
      await checkAllDuePrices();
    } catch (e) {
      console.warn("[swiftlist] price check:", e);
    } finally {
      priceRunning = false;
    }
  };
  priceTimer = setInterval(round, config.priceCheck.everyMs);
  priceTimer.unref();
  setTimeout(round, 30_000).unref();
}

/** For tests: pretend the server started at `at`. */
export function setRefreshBefore(at: number) {
  refreshBefore = at;
}

/** Gives items that failed to load another go, a few seconds apart, e.g. after an update fixed the store. */
export async function retryFailedItems(maxAgeDays = 30) {
  const since = Date.now() - maxAgeDays * 24 * 3600_000;
  const ids = db
    .prepare("SELECT id FROM items WHERE fetch_status = 'failed' AND url IS NOT NULL AND url != '' AND created_at >= ? LIMIT 200")
    .all(since) as { id: string }[];
  for (const { id } of ids) {
    await enrichItem(id);
    await new Promise((r) => setTimeout(r, 4000));
  }
}

/** The name an item gets while its real one is unknown. */
export function hostTitle(url: string) {
  try {
    return `Item from ${new URL(url).hostname.replace(/^www\./, "")}`;
  } catch {
    return "New item";
  }
}

// ---------- per-account limits ----------
// Anyone can sign up, so each account gets a fair share. A limit of 0 turns it off; the admin has none.

const daily = new Map<string, { n: number; reset: number }>();

/** Uses `amount` of today's allowance of `kind`; false (with a 429 sent) once it's used up. */
function takeDaily(req: Request, res: Response, kind: string, limit: number, what: string, amount = 1): boolean {
  if (!limit || req.user!.isAdmin) return true;
  const key = `${kind}:${req.user!.id}`;
  const now = Date.now();
  let e = daily.get(key);
  if (!e || e.reset < now) {
    if (daily.size > 50_000) for (const [k, v] of daily) if (v.reset < now) daily.delete(k);
    e = { n: 0, reset: now + 24 * 3600_000 };
    daily.set(key, e);
  }
  if (e.n + amount > limit) {
    res.setHeader("Retry-After", String(Math.ceil((e.reset - now) / 1000)));
    res.status(429).json({ error: `That's more than today's limit of ${limit} ${what}. Try again tomorrow.`, code: "limit" });
    return false;
  }
  e.n += amount;
  return true;
}

/** False (with a 403 sent) when adding `adding` items would take the list past its limit. */
function roomOnList(req: Request, res: Response, listId: string, adding: number): boolean {
  const max = config.limits.itemsPerList;
  if (!max || req.user!.isAdmin) return true;
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM items WHERE list_id = ?").get(listId) as { n: number };
  if (n + adding <= max) return true;
  res.status(403).json({ error: `A list can hold up to ${max} items. Start a new list for the rest.`, code: "limit" });
  return false;
}

// ---------- lists ----------

listsRouter.use(requireUser);

listsRouter.get("/lists", (req, res) => {
  const lists = db.prepare(
    `SELECT l.*, (SELECT COUNT(*) FROM items i WHERE i.list_id = l.id) AS item_count
     FROM lists l WHERE l.owner_id = ? ORDER BY l.updated_at DESC`,
  ).all(req.user!.id) as (List & { item_count: number })[];
  const previews = db.prepare(
    "SELECT image_url FROM items WHERE list_id = ? AND image_url IS NOT NULL ORDER BY position LIMIT 3",
  );
  const shared = db.prepare(
    `SELECT l.*, s.token, u.display_name AS owner_name,
            (SELECT COUNT(*) FROM items i WHERE i.list_id = l.id) AS item_count
     FROM list_members m JOIN shares s ON s.id = m.share_id AND s.revoked_at IS NULL
     JOIN lists l ON l.id = s.list_id JOIN users u ON u.id = l.owner_id
     WHERE m.user_id = ? AND l.owner_id != ? GROUP BY l.id ORDER BY l.updated_at DESC`,
  ).all(req.user!.id, req.user!.id) as (List & { token: string; owner_name: string; item_count: number })[];

  res.json({
    lists: lists.map((l) => ({
      ...serializeList(l), itemCount: l.item_count,
      previews: (previews.all(l.id) as { image_url: string }[]).map((p) => p.image_url),
    })),
    shared: shared.map((l) => ({
      ...serializeList(l), itemCount: l.item_count, ownerName: l.owner_name, token: l.token,
      previews: (previews.all(l.id) as { image_url: string }[]).map((p) => p.image_url),
    })),
  });
});

const listInput = z.object({
  title: z.string().trim().min(1, "Give your list a name.").max(80),
  description: z.string().trim().max(500).optional(),
  emoji: z.string().trim().min(1).max(8).optional(),
});

listsRouter.post("/lists", (req, res) => {
  const body = listInput.parse(req.body);
  const maxLists = config.limits.listsPerUser;
  if (maxLists && !req.user!.isAdmin) {
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM lists WHERE owner_id = ?").get(req.user!.id) as { n: number };
    if (n >= maxLists) return void res.status(403).json({ error: `You can have up to ${maxLists} lists.`, code: "limit" });
  }
  const now = Date.now();
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO lists (id, owner_id, title, description, emoji, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, req.user!.id, body.title, body.description ?? "", body.emoji ?? "🎁", now, now);
  res.status(201).json({ list: serializeList(db.prepare("SELECT * FROM lists WHERE id = ?").get(id) as List) });
});

listsRouter.get("/lists/:id", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const items = db.prepare("SELECT * FROM items WHERE list_id = ? ORDER BY position").all(list.id) as Item[];
  res.json({ list: serializeList(list), items: items.map(serializeItem) });
});

listsRouter.patch("/lists/:id", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const body = listInput.partial().parse(req.body);
  db.prepare("UPDATE lists SET title = ?, description = ?, emoji = ?, updated_at = ? WHERE id = ?").run(
    body.title ?? list.title, body.description ?? list.description, body.emoji ?? list.emoji, Date.now(), list.id,
  );
  const updated = serializeList(db.prepare("SELECT * FROM lists WHERE id = ?").get(list.id) as List);
  publish(list.id, "list.updated", updated);
  res.json({ list: updated });
});

listsRouter.delete("/lists/:id", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const pictures = savedImages({ listId: list.id });
  db.prepare("DELETE FROM lists WHERE id = ?").run(list.id);
  removeUnusedImages(pictures);
  publish(list.id, "list.deleted", { id: list.id });
  disconnect({ listId: list.id });
  res.json({ ok: true });
});

listsRouter.get("/lists/:id/events", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  subscribe({ res, listId: list.id, audience: "owner", name: req.user!.displayName, userId: req.user!.id, ip: req.ip });
});

// ---------- items ----------

const scrapeLimiter = rateLimit(40, 60_000);

listsRouter.post("/lists/:id/items", scrapeLimiter, (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const body = z.object({
    url: z.string().trim().url("That doesn't look like a link.").max(2000).optional(),
    title: z.string().trim().max(300).optional(),
    note: z.string().max(2000).optional(),
  }).refine((b) => b.url || b.title, "Paste a link or type a name.").parse(req.body);

  let url: string | null = null;
  if (body.url) {
    url = normalizeUrl(body.url);
    if (!/^https?:/.test(url)) return void res.status(400).json({ error: "Only web links are supported." });
  }
  if (!roomOnList(req, res, list.id, 1)) return;
  if (url && !takeDaily(req, res, "links", config.limits.linkChecksPerDay, "link checks")) return;
  const now = Date.now();
  const id = crypto.randomUUID();
  const { pos } = db.prepare("SELECT COALESCE(MIN(position), 1) - 1 AS pos FROM items WHERE list_id = ?").get(list.id) as { pos: number };
  db.prepare(
    `INSERT INTO items (id, list_id, url, title, note, position, fetch_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, list.id, url, body.title ?? "", body.note ?? "", pos, url ? "pending" : "ok", now, now);
  touchList(list.id);
  const item = getItem(id)!;
  emitItem(item, "item.created");
  res.status(201).json({ item: serializeItem(item) });
  if (url) void enrichItem(id);
});

const webLink = (u: string) => /^https?:\/\//i.test(u);

const itemPatch = z.object({
  title: z.string().trim().min(1).max(300),
  // Only web links: a javascript: or data: link would run on the pages family members open.
  url: z.string().trim().url().max(2000).refine(webLink, "Only web links are supported.").nullable(),
  priceCents: z.number().int().min(0).max(1_000_000_000).nullable(),
  listPriceCents: z.number().int().min(0).max(1_000_000_000).nullable(),
  currency: z.string().trim().length(3).toUpperCase().nullable(),
  imageUrl: z.string().trim().max(2000).nullable(),
  storeName: z.string().trim().max(60).nullable(),
  note: z.string().max(2000),
  priority: z.number().int().min(1).max(3),
  quantity: z.number().int().min(1).max(99),
}).partial();

listsRouter.patch("/items/:itemId", (req, res) => {
  const item = ownedItem(req, res);
  if (!item) return;
  const b = itemPatch.parse(req.body);
  if (b.imageUrl && !/^(https?:\/\/|\/images\/)/.test(b.imageUrl)) {
    return void res.status(400).json({ error: "Image must be a web link." });
  }
  const next = {
    title: b.title ?? item.title, url: b.url === undefined ? item.url : b.url,
    price_cents: b.priceCents === undefined ? item.price_cents : b.priceCents,
    list_price_cents: b.listPriceCents === undefined ? item.list_price_cents : b.listPriceCents || null,
    currency: b.currency === undefined ? item.currency : b.currency,
    image_url: b.imageUrl === undefined ? item.image_url : b.imageUrl,
    store_name: b.storeName === undefined ? item.store_name : b.storeName,
    note: b.note ?? item.note, priority: b.priority ?? item.priority, quantity: b.quantity ?? item.quantity,
  };
  db.prepare(
    `UPDATE items SET title=?, url=?, price_cents=?, list_price_cents=?, currency=?, image_url=?, store_name=?, note=?, priority=?,
       quantity=?, price_manual=?, list_price_manual=?, updated_at=?
     WHERE id=?`,
  ).run(next.title, next.url, next.price_cents, next.list_price_cents, next.currency, next.image_url, next.store_name, next.note,
    next.priority, next.quantity,
    // A price the owner typed in stays put: the daily check won't replace it until they tap "Refetch details".
    next.price_cents !== item.price_cents || item.price_manual ? 1 : 0,
    next.list_price_cents !== item.list_price_cents || item.list_price_manual ? 1 : 0,
    Date.now(), item.id);
  touchList(item.list_id);
  const updated = getItem(item.id)!;
  emitItem(updated, "item.updated");
  res.json({ item: serializeItem(updated) });
});

listsRouter.post("/items/:itemId/refresh", scrapeLimiter, async (req, res) => {
  const item = ownedItem(req, res);
  if (!item) return;
  if (!item.url) return void res.status(400).json({ error: "This item has no link to check." });
  if (!takeDaily(req, res, "links", config.limits.linkChecksPerDay, "link checks")) return;
  db.prepare("UPDATE items SET fetch_status = 'pending' WHERE id = ?").run(item.id);
  emitItem(getItem(item.id)!, "item.updated");
  await enrichItem(item.id, { override: true });
  res.json({ item: serializeItem(getItem(item.id)!) });
});

listsRouter.delete("/items/:itemId", (req, res) => {
  const item = ownedItem(req, res);
  if (!item) return;
  const pictures = savedImages({ itemId: item.id });
  db.prepare("DELETE FROM items WHERE id = ?").run(item.id);
  removeUnusedImages(pictures);
  touchList(item.list_id);
  publish(item.list_id, "item.deleted", { id: item.id });
  res.json({ ok: true });
});

listsRouter.post("/lists/:id/reorder", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const { ids } = z.object({ ids: z.array(z.string()).max(2000) }).parse(req.body);
  const update = db.prepare("UPDATE items SET position = ? WHERE id = ? AND list_id = ?");
  db.transaction(() => ids.forEach((id, i) => update.run(i, id, list.id)))();
  publish(list.id, "items.reordered", { ids });
  res.json({ ok: true });
});

// ---------- import ----------

const importLimiter = rateLimit(8, 60_000);

/** Reads a public Amazon wish list (or a saved copy of one) and returns its items for the preview. */
listsRouter.post("/lists/:id/import/amazon/preview", importLimiter, async (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const body = z.object({
    url: z.string().trim().min(1).max(2000).optional(),
    html: z.string().min(1).max(15_000_000).optional(),
  }).refine((b) => b.url || b.html, "Paste the link to your Amazon wish list.").parse(req.body);
  if (!takeDaily(req, res, "imports", config.limits.importsPerDay, "imports")) return;
  try {
    const result = body.html ? parseSavedAmazonList(body.html) : await fetchAmazonList(body.url!);
    // Saved pages carry pictures inline; store them now so the preview and import use small local links.
    for (const item of result.items) {
      if (item.imageUrl?.startsWith("data:")) item.imageUrl = await saveDataImage(item.imageUrl);
    }
    const existing = new Set(
      (db.prepare("SELECT url FROM items WHERE list_id = ? AND url IS NOT NULL").all(list.id) as { url: string }[])
        .map((r) => normalizeUrl(r.url)),
    );
    res.json({
      listName: result.listName,
      partial: result.partial,
      items: result.items.map((i) => ({ ...i, alreadyOnList: !!i.url && existing.has(normalizeUrl(i.url)) })),
    });
  } catch (err) {
    if (err instanceof AmazonImportError) return void res.status(422).json({ error: err.message, code: err.code });
    console.warn(`[swiftlist] amazon import failed: ${(err as Error).message}`);
    res.status(502).json({
      error: "The fox couldn't reach Amazon. Check your connection and try again, or upload the saved page instead.",
      code: "blocked",
    });
  }
});

const importItem = z.object({
  title: z.string().trim().min(1).max(300),
  url: z.string().trim().url().max(2000).refine((u) => /^https?:\/\//i.test(u)).nullable(),
  priceCents: z.number().int().min(0).max(1_000_000_000).nullable(),
  currency: z.string().trim().length(3).toUpperCase().nullable(),
  imageUrl: z.string().trim().max(2000)
    .refine((u) => /^https?:\/\/\S+$/i.test(u) || /^\/images\/[a-f0-9]{32}\.(jpg|png|webp|gif|avif)$/.test(u), "Image must be a web link.")
    .nullable(),
  note: z.string().max(2000).default(""),
  quantity: z.number().int().min(1).max(99).default(1),
});

/** Adds picked items as ordinary items, keeping their order, at the top of the list. */
listsRouter.post("/lists/:id/import", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const { items, storeName } = z.object({
    items: z.array(importItem).min(1, "Pick at least one item.").max(500),
    storeName: z.string().trim().max(60).default("Amazon"),
  }).parse(req.body);
  if (!roomOnList(req, res, list.id, items.length)) return;

  const now = Date.now();
  const { pos } = db.prepare("SELECT COALESCE(MIN(position), 1) - 1 AS pos FROM items WHERE list_id = ?").get(list.id) as { pos: number };
  const insert = db.prepare(
    `INSERT INTO items (id, list_id, url, title, price_cents, currency, image_url, store_name, note, quantity, position, fetch_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?)`,
  );
  const history = db.prepare("INSERT INTO price_history (item_id, price_cents, checked_at) VALUES (?, ?, ?)");
  const ids: string[] = [];
  db.transaction(() => {
    items.forEach((it, i) => {
      const id = crypto.randomUUID();
      ids.push(id);
      const url = it.url ? normalizeUrl(it.url) : null;
      insert.run(id, list.id, url, it.title, it.priceCents, it.priceCents == null ? null : it.currency, it.imageUrl,
        storeName, it.note, it.quantity, pos - items.length + 1 + i, now, now);
      if (it.priceCents != null) history.run(id, it.priceCents, now);
    });
  })();
  touchList(list.id);
  const created = ids.map((id) => getItem(id)!);
  created.forEach((item) => emitItem(item, "item.created"));
  res.status(201).json({ items: created.map(serializeItem) });
  void cacheImportedImages(ids);
});

/** Copies imported pictures into the data folder one at a time, so lists never show broken hotlinks. */
async function cacheImportedImages(ids: string[]) {
  for (const id of ids) {
    const item = getItem(id);
    if (!item?.image_url || !/^https?:/.test(item.image_url)) continue;
    const local = await cacheImage(item.image_url);
    if (!local) continue;
    const current = getItem(id);
    if (!current || current.image_url !== item.image_url) continue;
    db.prepare("UPDATE items SET image_url = ?, updated_at = ? WHERE id = ?").run(local, Date.now(), id);
    emitItem(getItem(id)!, "item.updated");
  }
}

// ---------- shares ----------

listsRouter.get("/lists/:id/shares", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const shares = db.prepare("SELECT * FROM shares WHERE list_id = ? AND revoked_at IS NULL ORDER BY created_at").all(list.id) as Share[];
  res.json({ shares: shares.map(serializeShare) });
});

listsRouter.post("/lists/:id/shares", (req, res) => {
  const list = ownedList(req, res);
  if (!list) return;
  const { role } = z.object({ role: z.enum(["viewer", "claimer"]) }).parse(req.body);
  const existing = db.prepare("SELECT * FROM shares WHERE list_id = ? AND role = ? AND revoked_at IS NULL").get(list.id, role) as Share | undefined;
  if (existing) return void res.json({ share: serializeShare(existing) });
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO shares (id, list_id, token, role, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, list.id, randomToken(18), role, Date.now());
  res.status(201).json({ share: serializeShare(db.prepare("SELECT * FROM shares WHERE id = ?").get(id) as Share) });
});

listsRouter.delete("/shares/:shareId", (req, res) => {
  const share = db.prepare(
    "SELECT s.* FROM shares s JOIN lists l ON l.id = s.list_id WHERE s.id = ? AND l.owner_id = ?",
  ).get(req.params.shareId, req.user!.id) as Share | undefined;
  if (!share) return void res.status(404).json({ error: "Share link not found." });
  db.prepare("UPDATE shares SET revoked_at = ? WHERE id = ?").run(Date.now(), share.id);
  publish(share.list_id, "share.revoked", { token: share.token }, "shared");
  // People who opened the revoked link stop getting live updates right away.
  disconnect({ shareId: share.id });
  res.json({ ok: true });
});
