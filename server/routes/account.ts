import { Router } from "express";
import { z } from "zod";
import { counter, destroySession, rateLimit, requireAdmin, requireUser, toPublicUser, verifyPassword } from "../auth.js";
import { db, type Item, type List, type Share, type User } from "../db.js";
import { disconnect } from "../events.js";
import { removeUnusedImages, savedImages } from "../images.js";
import { acceptTerms, legalDetails, publicLegalInfo, saveLegalDetails } from "../legal.js";

/** Legal details, agreeing to the terms, and people's rights over their own data: download it and delete it. */
export const accountRouter = Router();

accountRouter.get("/legal", (_req, res) => {
  res.json(publicLegalInfo());
});

accountRouter.get("/admin/legal", requireAdmin, (_req, res) => {
  res.json(legalDetails());
});

const line = (max: number) => z.string().trim().max(max);
accountRouter.put("/admin/legal", requireAdmin, (req, res) => {
  const body = z.object({
    operatorName: line(100),
    contactEmail: z.union([z.literal(""), z.string().trim().email("Enter a valid contact email.").max(200)]),
    location: line(100),
    postalAddress: line(300),
    phone: line(40),
  }).parse(req.body);
  saveLegalDetails(body);
  res.json(legalDetails());
});

accountRouter.post("/me/terms", requireUser, (req, res) => {
  acceptTerms(req.user!.id);
  res.json({ user: toPublicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(req.user!.id) as User) });
});

const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

/** Everything Swiftlist stores about the signed-in person, as a file. */
accountRouter.get("/me/export", requireUser, rateLimit(10, 60_000), (req, res) => {
  const id = req.user!.id;
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User;
  const lists = db.prepare("SELECT * FROM lists WHERE owner_id = ? ORDER BY created_at").all(id) as List[];
  const items = db.prepare("SELECT * FROM items WHERE list_id = ? ORDER BY position");
  const prices = db.prepare("SELECT price_cents, checked_at FROM price_history WHERE item_id = ? ORDER BY checked_at");
  const shares = db.prepare("SELECT * FROM shares WHERE list_id = ? ORDER BY created_at");
  const terms = db.prepare("SELECT version, accepted_at FROM terms_acceptances WHERE user_id = ? ORDER BY accepted_at")
    .all(id) as { version: string; accepted_at: number }[];
  const sessions = db.prepare("SELECT created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at")
    .all(id) as { created_at: number; expires_at: number }[];
  const claims = db.prepare(
    `SELECT i.title, i.url, l.title AS list, c.quantity, c.created_at FROM claims c
     JOIN items i ON i.id = c.item_id JOIN lists l ON l.id = i.list_id WHERE c.user_id = ? ORDER BY c.created_at`,
  ).all(id) as { title: string; url: string | null; list: string; quantity: number; created_at: number }[];
  const joined = db.prepare(
    `SELECT l.title, u.display_name AS owner, m.joined_at FROM list_members m JOIN shares s ON s.id = m.share_id
     JOIN lists l ON l.id = s.list_id JOIN users u ON u.id = l.owner_id WHERE m.user_id = ? ORDER BY m.joined_at`,
  ).all(id) as { title: string; owner: string; joined_at: number }[];

  res.setHeader("Content-Disposition", 'attachment; filename="swiftlist-data.json"');
  res.type("application/json").send(JSON.stringify({
    exportedAt: new Date().toISOString(),
    // Said out loud so the file never spoils a surprise and never looks like it hides something.
    note: "Gifts other people marked on your lists are left out, so they stay a surprise. Your password is stored only as a scrambled hash and is not included.",
    account: { id, name: user.display_name, email: user.email, createdAt: iso(user.created_at) },
    termsAccepted: terms.map((t) => ({ version: t.version, at: iso(t.accepted_at) })),
    signedInSessions: sessions.map((s) => ({ startedAt: iso(s.created_at), endsAt: iso(s.expires_at) })),
    lists: lists.map((l) => ({
      title: l.title, description: l.description, emoji: l.emoji, createdAt: iso(l.created_at), updatedAt: iso(l.updated_at),
      shareLinks: (shares.all(l.id) as Share[]).map((s) => ({ kind: s.role, createdAt: iso(s.created_at), turnedOffAt: iso(s.revoked_at) })),
      items: (items.all(l.id) as Item[]).map((i) => ({
        title: i.title, url: i.url, store: i.store_name, priceCents: i.price_cents, regularPriceCents: i.list_price_cents,
        currency: i.currency, image: i.image_url, note: i.note, priority: i.priority, quantity: i.quantity,
        createdAt: iso(i.created_at), updatedAt: iso(i.updated_at),
        priceHistory: (prices.all(i.id) as { price_cents: number; checked_at: number }[]).map((p) => ({ priceCents: p.price_cents, at: iso(p.checked_at) })),
      })),
    })),
    giftsYouMarked: claims.map((c) => ({ item: c.title, url: c.url, list: c.list, quantity: c.quantity, at: iso(c.created_at) })),
    listsSharedWithYou: joined.map((j) => ({ list: j.title, owner: j.owner, firstOpenedAt: iso(j.joined_at) })),
  }, null, 2));
});

const deleteTries = counter(10, 15 * 60_000);

/** Deletes the signed-in person's account. Lists, items, share links, claims and sessions go with it (ON DELETE CASCADE). */
accountRouter.delete("/me", requireUser, async (req, res) => {
  const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
  const id = req.user!.id;
  if (req.user!.isAdmin) {
    return void res.status(403).json({ error: "The admin account runs this Swiftlist, so it can't be deleted here." });
  }
  if (!deleteTries.hit(id)) return void res.status(429).json({ error: "Too many tries. Wait 15 minutes." });
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User;
  if (!(await verifyPassword(password, user.password_hash))) return void res.status(400).json({ error: "That password isn't right." });
  const lists = db.prepare("SELECT id FROM lists WHERE owner_id = ?").all(id) as { id: string }[];
  const pictures = savedImages({ userId: id });
  destroySession(req, res);
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
  removeUnusedImages(pictures);
  for (const l of lists) disconnect({ listId: l.id });
  // Take their name off other people's lists they have open, too.
  disconnect({ userId: id });
  console.log("[swiftlist] An account was deleted by its owner");
  res.json({ ok: true });
});
