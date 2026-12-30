import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../auth.js";
import { config } from "../config.js";
import { db, setSetting, signupsOpen, type User } from "../db.js";
import { disconnect } from "../events.js";
import { removeUnusedImages, savedImages } from "../images.js";
import { cancelInvite, createInvite, listInvites } from "../invites.js";
import { browserStatus } from "../scraper/browser.js";
import { checkForUpdates, UPDATE_EXIT_CODE } from "../updater.js";

export const adminRouter = Router();

let updating = false;

adminRouter.get("/admin/update", requireAdmin, async (req, res) => {
  res.json(await checkForUpdates(req.query.refresh === "1"));
});

adminRouter.post("/admin/update", requireAdmin, async (_req, res) => {
  const info = await checkForUpdates(true);
  if (!info.canUpdate) {
    return void res.status(409).json({ error: info.reason ?? "Swiftlist is already up to date." });
  }
  if (updating) return void res.status(409).json({ error: "An update is already running." });
  updating = true;
  console.log(`[swiftlist] Update requested: ${info.current.shortSha} → ${info.upstream} (${info.behind} new)`);
  res.json({ ok: true, from: info.current.sha });
  // Hand over to the launcher (scripts/run.mjs), which pulls, rebuilds and restarts us.
  setTimeout(() => process.exit(UPDATE_EXIT_CODE), 300);
});

adminRouter.get("/admin/browser", requireAdmin, async (_req, res) => {
  res.json({ status: await browserStatus(), platform: process.platform, appDir: process.cwd() });
});

adminRouter.get("/admin/users", requireAdmin, (_req, res) => {
  const users = db.prepare(
    `SELECT u.id, u.email, u.display_name, u.is_admin, u.created_at, u.disabled_at,
            (SELECT COUNT(*) FROM lists l WHERE l.owner_id = u.id) AS list_count,
            (SELECT COUNT(*) FROM items i JOIN lists l ON l.id = i.list_id WHERE l.owner_id = u.id) AS item_count
     FROM users u ORDER BY u.created_at DESC`,
  ).all() as (Pick<User, "id" | "email" | "display_name" | "is_admin" | "created_at" | "disabled_at"> & { list_count: number; item_count: number })[];
  res.json({
    users: users.map((u) => ({
      id: u.id, email: u.email, displayName: u.display_name, isAdmin: u.is_admin === 1, createdAt: u.created_at,
      disabled: u.disabled_at != null, listCount: u.list_count, itemCount: u.item_count,
    })),
  });
});

adminRouter.get("/admin/settings", requireAdmin, (_req, res) => {
  res.json({ signupsOpen: signupsOpen(), limits: config.limits });
});

adminRouter.patch("/admin/settings", requireAdmin, (req, res) => {
  const body = z.object({ signupsOpen: z.boolean() }).parse(req.body);
  setSetting("signups", body.signupsOpen ? "open" : "closed");
  console.log(`[swiftlist] ${req.user!.email} ${body.signupsOpen ? "opened sign-ups to everyone" : "made sign-ups invite only"}`);
  res.json({ signupsOpen: signupsOpen(), limits: config.limits });
});

adminRouter.get("/admin/invites", requireAdmin, (_req, res) => {
  res.json({ invites: listInvites() });
});

adminRouter.post("/admin/invites", requireAdmin, (req, res) => {
  const { label } = z.object({ label: z.string().trim().max(60).default("") }).parse(req.body);
  res.status(201).json(createInvite(label));
});

adminRouter.delete("/admin/invites/:id", requireAdmin, (req, res) => {
  if (!cancelInvite(String(req.params.id))) return void res.status(404).json({ error: "That invite was already used or cancelled." });
  res.json({ ok: true });
});

/** The admin can't turn off or delete their own account or another admin's. */
function targetUser(id: string, adminId: string): { user?: User; error?: string } {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User | undefined;
  if (!user) return { error: "That account doesn't exist anymore." };
  if (user.id === adminId || user.is_admin) return { error: "Admin accounts can't be turned off or deleted here." };
  return { user };
}

/** Turns an account off (signs it out everywhere and blocks sign-in) or back on. */
adminRouter.patch("/admin/users/:id", requireAdmin, (req, res) => {
  const { disabled } = z.object({ disabled: z.boolean() }).parse(req.body);
  const t = targetUser(String(req.params.id), req.user!.id);
  if (!t.user) return void res.status(t.error?.startsWith("That") ? 404 : 403).json({ error: t.error });
  db.transaction(() => {
    db.prepare("UPDATE users SET disabled_at = ? WHERE id = ?").run(disabled ? Date.now() : null, t.user!.id);
    if (disabled) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(t.user!.id);
  })();
  if (disabled) for (const l of listIds(t.user.id)) disconnect({ listId: l });
  console.log(`[swiftlist] ${req.user!.email} turned ${disabled ? "off" : "on"} ${t.user.email}`);
  res.json({ ok: true });
});

/** Deletes an account with all of its lists, items, share links and claims. */
adminRouter.delete("/admin/users/:id", requireAdmin, (req, res) => {
  const t = targetUser(String(req.params.id), req.user!.id);
  if (!t.user) return void res.status(t.error?.startsWith("That") ? 404 : 403).json({ error: t.error });
  const lists = listIds(t.user.id);
  const pictures = savedImages({ userId: t.user.id });
  db.prepare("DELETE FROM users WHERE id = ?").run(t.user.id);
  removeUnusedImages(pictures);
  for (const l of lists) disconnect({ listId: l });
  disconnect({ userId: t.user.id });
  console.log(`[swiftlist] ${req.user!.email} deleted ${t.user.email}`);
  res.json({ ok: true });
});

const listIds = (userId: string) =>
  (db.prepare("SELECT id FROM lists WHERE owner_id = ?").all(userId) as { id: string }[]).map((r) => r.id);
