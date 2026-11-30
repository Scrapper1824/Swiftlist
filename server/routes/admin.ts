import { Router } from "express";
import { requireAdmin } from "../auth.js";
import { db } from "../db.js";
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
    `SELECT u.id, u.email, u.display_name, u.is_admin, u.created_at,
            (SELECT COUNT(*) FROM lists l WHERE l.owner_id = u.id) AS list_count
     FROM users u ORDER BY u.created_at`,
  ).all() as { id: string; email: string; display_name: string; is_admin: number; created_at: number; list_count: number }[];
  res.json({
    users: users.map((u) => ({
      id: u.id, email: u.email, displayName: u.display_name, isAdmin: u.is_admin === 1, createdAt: u.created_at, listCount: u.list_count,
    })),
  });
});
