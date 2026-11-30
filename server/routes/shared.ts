import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { db, type Item, type List, type Share } from "../db.js";
import { publish, subscribe } from "../events.js";
import { serializeItem, serializeList } from "./lists.js";

/** Public, token-guarded access to a shared list. Owners never see claims. */
export const sharedRouter = Router();

function activeShare(req: Request, res: Response): (Share & { owner_id: string; owner_name: string }) | null {
  const share = db.prepare(
    `SELECT s.*, l.owner_id, u.display_name AS owner_name FROM shares s
     JOIN lists l ON l.id = s.list_id JOIN users u ON u.id = l.owner_id
     WHERE s.token = ? AND s.revoked_at IS NULL`,
  ).get(req.params.token) as (Share & { owner_id: string; owner_name: string }) | undefined;
  if (!share) {
    res.status(404).json({ error: "This share link doesn't work anymore. Ask for a new one." });
    return null;
  }
  return share;
}

type ClaimRow = { item_id: string; user_id: string; quantity: number; display_name: string };

function claimsFor(listId: string, itemId?: string) {
  const rows = db.prepare(
    `SELECT c.item_id, c.user_id, c.quantity, u.display_name FROM claims c
     JOIN items i ON i.id = c.item_id JOIN users u ON u.id = c.user_id
     WHERE i.list_id = ? ${itemId ? "AND c.item_id = ?" : ""}`,
  ).all(...(itemId ? [listId, itemId] : [listId])) as ClaimRow[];
  const map: Record<string, { userId: string; name: string; quantity: number }[]> = {};
  for (const r of rows) (map[r.item_id] ??= []).push({ userId: r.user_id, name: r.display_name, quantity: r.quantity });
  return map;
}

sharedRouter.get("/shared/:token", (req, res) => {
  const share = activeShare(req, res);
  if (!share) return;
  const isOwner = req.user?.id === share.owner_id;
  if (req.user && !isOwner) {
    db.prepare("INSERT OR IGNORE INTO list_members (share_id, user_id, joined_at) VALUES (?, ?, ?)")
      .run(share.id, req.user.id, Date.now());
  }
  const list = db.prepare("SELECT * FROM lists WHERE id = ?").get(share.list_id) as List;
  const items = db.prepare("SELECT * FROM items WHERE list_id = ? ORDER BY position").all(list.id) as Item[];
  res.json({
    list: serializeList(list),
    ownerName: share.owner_name,
    role: share.role,
    isOwner,
    items: items.map(serializeItem),
    // Hide claims from the owner so gifts stay a surprise.
    claims: isOwner ? {} : claimsFor(list.id),
  });
});

sharedRouter.get("/shared/:token/events", (req, res) => {
  const share = activeShare(req, res);
  if (!share) return;
  const isOwner = req.user?.id === share.owner_id;
  subscribe({
    res, listId: share.list_id, audience: isOwner ? "owner" : "shared",
    name: req.user?.displayName ?? "Guest", userId: isOwner ? null : req.user?.id ?? null,
    shareId: share.id, ip: req.ip,
  });
});

async function changeClaim(req: Request, res: Response, claim: boolean) {
  const share = activeShare(req, res);
  if (!share) return;
  if (share.role !== "claimer") return void res.status(403).json({ error: "This link is view-only." });
  if (req.user!.id === share.owner_id) return void res.status(403).json({ error: "No peeking at your own gifts!" });
  const item = db.prepare("SELECT * FROM items WHERE id = ? AND list_id = ?").get(req.params.itemId, share.list_id) as Item | undefined;
  if (!item) return void res.status(404).json({ error: "That item was removed." });

  if (claim) {
    const { quantity } = z.object({ quantity: z.number().int().min(1).max(99).default(1) }).parse(req.body ?? {});
    // Check and claim in one transaction so two people can't both take the last one.
    const ok = db.transaction(() => {
      const taken = (db.prepare(
        "SELECT COALESCE(SUM(quantity), 0) AS n FROM claims WHERE item_id = ? AND user_id != ?",
      ).get(item.id, req.user!.id) as { n: number }).n;
      if (taken + quantity > item.quantity) return false;
      db.prepare(
        `INSERT INTO claims (item_id, user_id, quantity, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(item_id, user_id) DO UPDATE SET quantity = excluded.quantity`,
      ).run(item.id, req.user!.id, quantity, Date.now());
      return true;
    }).immediate();
    if (!ok) return void res.status(409).json({ error: "Someone else already got this one." });
  } else {
    db.prepare("DELETE FROM claims WHERE item_id = ? AND user_id = ?").run(item.id, req.user!.id);
  }
  const claims = claimsFor(share.list_id, item.id)[item.id] ?? [];
  publish(share.list_id, "claims.updated", { itemId: item.id, claims }, "shared");
  res.json({ itemId: item.id, claims });
}

sharedRouter.post("/shared/:token/items/:itemId/claim", requireUser, (req, res) => changeClaim(req, res, true));
sharedRouter.delete("/shared/:token/items/:itemId/claim", requireUser, (req, res) => changeClaim(req, res, false));
