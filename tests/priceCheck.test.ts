import fs from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A throwaway database for this file.
vi.hoisted(() => {
  process.env.DATA_DIR = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "swiftlist-test-"));
});

const scrape = vi.fn();
vi.mock("../server/scraper/index.js", async (orig) => ({
  ...(await orig<typeof import("../server/scraper/index.js")>()),
  scrapeProduct: (...a: unknown[]) => scrape(...a),
  cacheImage: async () => null,
}));
const published: { event: string; data: { id: string; priceCents: number | null; originalPriceCents: number | null; onSale: boolean } }[] = [];
vi.mock("../server/events.js", () => ({
  publish: (_list: string, event: string, data: never) => published.push({ event, data }),
  subscribe: () => {}, disconnect: () => {},
}));

const { db, migrate } = await import("../server/db");
const { checkAllDuePrices, checkDuePrices, enrichItem, serializeItem, setRefreshBefore } = await import("../server/routes/lists");
type Item = import("../server/db").Item;

const DAY = 24 * 3600_000;
const meta = (priceCents: number | null, listPriceCents: number | null = null) => ({
  title: "Bespoke Hood", priceCents, listPriceCents, currency: "USD", imageUrl: null, storeName: "Samsung US", finalUrl: "",
});
const item = (id: string) => db.prepare("SELECT * FROM items WHERE id = ?").get(id) as Item;

function addItem(id: string, fields: Partial<Item> = {}) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO items (id, list_id, url, title, price_cents, currency, position, fetch_status, created_at, updated_at, price_checked_at)
     VALUES (?, 'L', ?, 'Bespoke Hood', ?, 'USD', 0, ?, ?, ?, ?)`,
  ).run(id, fields.url === undefined ? `https://shop.example.com/${id}` : fields.url, fields.price_cents ?? 89900,
    fields.fetch_status ?? "ok", now, now, fields.price_checked_at === undefined ? now - 2 * DAY : fields.price_checked_at);
  for (const k of ["list_price_cents", "price_manual", "list_price_manual"] as const) {
    if (fields[k] !== undefined) db.prepare(`UPDATE items SET ${k} = ? WHERE id = ?`).run(fields[k], id);
  }
}

beforeAll(() => {
  migrate();
  db.prepare("INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES ('U', 'a@b.c', 'A', 'x', 0)").run();
  db.prepare("INSERT INTO lists (id, owner_id, title, created_at, updated_at) VALUES ('L', 'U', 'Kitchen', 0, 0)").run();
});
beforeEach(() => {
  db.exec("DELETE FROM items");
  scrape.mockReset();
  published.length = 0;
  setRefreshBefore(0);
});

describe("original price on items", () => {
  it("shows the store's regular price as a sale", () => {
    addItem("a", { list_price_cents: 129900 });
    expect(serializeItem(item("a"))).toMatchObject({ priceCents: 89900, originalPriceCents: 129900, onSale: true });
  });

  it("shows a big discount", () => {
    addItem("a", { price_cents: 2999, list_price_cents: 32500 });
    expect(serializeItem(item("a"))).toMatchObject({ originalPriceCents: 32500, onSale: true });
  });

  it("only counts a drop since the item was added when it is at least 2%", () => {
    addItem("a", { price_cents: 26600 });
    db.prepare("INSERT INTO price_history (item_id, price_cents, checked_at) VALUES ('a', 26800, 1)").run();
    expect(serializeItem(item("a"))).toMatchObject({ originalPriceCents: null });
    db.prepare("UPDATE items SET price_cents = 24900 WHERE id = 'a'").run();
    expect(serializeItem(item("a"))).toMatchObject({ originalPriceCents: 26800, onSale: false });
  });

  it("hides a regular price that is no longer above the price", () => {
    addItem("a", { list_price_cents: 80000 });
    expect(serializeItem(item("a"))).toMatchObject({ originalPriceCents: null, onSale: false });
  });

  it("saves the regular price when a link is read", async () => {
    addItem("a", { fetch_status: "pending" });
    scrape.mockResolvedValue(meta(99900, 139900));
    await enrichItem("a");
    expect(item("a")).toMatchObject({ price_cents: 99900, list_price_cents: 139900 });
  });
});

describe("daily price check", () => {
  it("updates prices that are a day old, and pushes the change live", async () => {
    addItem("old");
    addItem("fresh", { price_checked_at: Date.now() - 3600_000 });
    scrape.mockResolvedValue(meta(79900, 129900));
    const r = await checkDuePrices({ batch: 10, gapMs: 0 });
    expect(r).toEqual({ checked: 1, changed: 1 });
    expect(scrape).toHaveBeenCalledWith("https://shop.example.com/old", { fresh: true });
    expect(item("old")).toMatchObject({ price_cents: 79900, list_price_cents: 129900 });
    expect(item("old").price_checked_at).toBeGreaterThan(Date.now() - 5000);
    expect(item("fresh").price_cents).toBe(89900);
    expect(published).toHaveLength(1);
    expect(published[0].data).toMatchObject({ id: "old", priceCents: 79900, originalPriceCents: 129900, onSale: true });
  });

  it("checks never-checked items first and respects the batch size", async () => {
    addItem("a", { price_checked_at: Date.now() - 3 * DAY });
    addItem("b", { price_checked_at: null });
    scrape.mockResolvedValue(meta(89900));
    await checkDuePrices({ batch: 1, gapMs: 0 });
    expect(scrape).toHaveBeenCalledTimes(1);
    expect(scrape.mock.calls[0][0]).toBe("https://shop.example.com/b");
  });

  it("clears the regular price when the sale ends", async () => {
    addItem("a", { list_price_cents: 129900 });
    scrape.mockResolvedValue(meta(129900, null));
    await checkDuePrices({ batch: 10, gapMs: 0 });
    expect(item("a")).toMatchObject({ price_cents: 129900, list_price_cents: null });
  });

  it("leaves prices the owner typed in alone", async () => {
    addItem("a", { price_cents: 50000, price_manual: 1, list_price_cents: 60000, list_price_manual: 1 });
    scrape.mockResolvedValue(meta(79900, 129900));
    await checkDuePrices({ batch: 10, gapMs: 0 });
    expect(item("a")).toMatchObject({ price_cents: 50000, list_price_cents: 60000 });
    expect(published).toHaveLength(0);
  });

  it("keeps the last price when the store can't be read, and tries again tomorrow", async () => {
    addItem("a");
    scrape.mockRejectedValue(new Error("blocked"));
    const r = await checkDuePrices({ batch: 10, gapMs: 0 });
    expect(r.changed).toBe(0);
    expect(item("a")).toMatchObject({ price_cents: 89900, fetch_status: "ok" });
    expect(item("a").price_checked_at).toBeGreaterThan(Date.now() - 5000);
    expect((await checkDuePrices({ batch: 10, gapMs: 0 })).checked).toBe(0);
  });

  it("skips items without a link and items that failed to load", async () => {
    addItem("nolink", { url: null });
    addItem("failed", { fetch_status: "failed" });
    expect((await checkDuePrices({ batch: 10, gapMs: 0 })).checked).toBe(0);
  });

  it("reads every price again after the server starts, even ones read an hour ago", async () => {
    addItem("a", { price_checked_at: Date.now() - 3600_000 });
    addItem("b", { price_checked_at: Date.now() - 7200_000 });
    addItem("c", { price_checked_at: Date.now() - 60_000 });
    scrape.mockResolvedValue(meta(2999, null));
    expect((await checkAllDuePrices({ batch: 10, gapMs: 0 })).checked).toBe(0);
    setRefreshBefore(Date.now());
    // Works through all of them, batch after batch.
    expect(await checkAllDuePrices({ batch: 2, gapMs: 0 })).toEqual({ checked: 3, changed: 3 });
    expect((await checkAllDuePrices({ batch: 2, gapMs: 0 })).checked).toBe(0);
  });

  it("clears a wrong sale price when the store no longer shows one", async () => {
    addItem("a", { price_cents: 2999, list_price_cents: 32500 });
    setRefreshBefore(Date.now());
    scrape.mockResolvedValue(meta(2999, null));
    await checkAllDuePrices({ batch: 10, gapMs: 0 });
    expect(item("a").list_price_cents).toBeNull();
  });

  it("only records a price in the history when it changed", async () => {
    addItem("a");
    scrape.mockResolvedValue(meta(89900));
    await checkDuePrices({ batch: 10, gapMs: 0 });
    db.prepare("UPDATE items SET price_checked_at = 0").run();
    await checkDuePrices({ batch: 10, gapMs: 0 });
    const n = db.prepare("SELECT COUNT(*) AS n FROM price_history WHERE item_id = 'a'").get() as { n: number };
    expect(n.n).toBe(1);
  });
});

// Keep the temp folder tidy.
process.on("exit", () => fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));
