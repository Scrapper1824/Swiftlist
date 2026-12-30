import Database from "better-sqlite3";
import path from "node:path";
import { config } from "./config.js";

export const db = new Database(path.join(config.dataDir, "swiftlist.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

/** Ordered schema migrations. Append new entries; never edit old ones. */
const migrations: string[] = [
  `
  CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    id_hash    TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER
  );
  CREATE TABLE lists (
    id          TEXT PRIMARY KEY,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    emoji       TEXT NOT NULL DEFAULT '🎁',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX lists_owner ON lists(owner_id);
  CREATE TABLE items (
    id           TEXT PRIMARY KEY,
    list_id      TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    url          TEXT,
    title        TEXT NOT NULL DEFAULT '',
    price_cents  INTEGER,
    currency     TEXT,
    image_url    TEXT,
    store_name   TEXT,
    note         TEXT NOT NULL DEFAULT '',
    priority     INTEGER NOT NULL DEFAULT 2,
    quantity     INTEGER NOT NULL DEFAULT 1,
    position     REAL NOT NULL,
    fetch_status TEXT NOT NULL DEFAULT 'ok',
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  );
  CREATE INDEX items_list ON items(list_id, position);
  CREATE TABLE shares (
    id         TEXT PRIMARY KEY,
    list_id    TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    token      TEXT NOT NULL UNIQUE,
    role       TEXT NOT NULL CHECK (role IN ('viewer','claimer')),
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  );
  CREATE INDEX shares_list ON shares(list_id);
  CREATE TABLE list_members (
    share_id  TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
    user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (share_id, user_id)
  );
  CREATE TABLE claims (
    item_id    TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    quantity   INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, user_id)
  );
  CREATE TABLE price_history (
    item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    price_cents INTEGER NOT NULL,
    checked_at  INTEGER NOT NULL
  );
  CREATE INDEX price_history_item ON price_history(item_id, checked_at);
  `,
  // v2: admin accounts. The oldest existing user becomes the admin.
  `
  ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET is_admin = 1 WHERE id = (SELECT id FROM users ORDER BY created_at LIMIT 1);
  `,
  // v3: admins can turn accounts off, and site settings such as whether sign-ups are open.
  `
  ALTER TABLE users ADD COLUMN disabled_at INTEGER;
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // v4: the store's regular ("was") price for sale items, which prices the owner typed in by hand
  // (the daily price check leaves those alone), and when the price was last checked.
  `
  ALTER TABLE items ADD COLUMN list_price_cents INTEGER;
  ALTER TABLE items ADD COLUMN price_manual INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN list_price_manual INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN price_checked_at INTEGER;
  CREATE INDEX items_price_check ON items(price_checked_at) WHERE url IS NOT NULL;
  `,
  // v5: Amazon prices read before v1.4.2 could come from other products on the page, which made
  // "Price drop" compare against a wrong first price. Start their history over; the price check
  // at start reads them again.
  `
  DELETE FROM price_history WHERE item_id IN (SELECT id FROM items WHERE url LIKE '%amazon.%' OR url LIKE '%amzn.%');
  UPDATE items SET list_price_cents = NULL WHERE list_price_manual = 0 AND (url LIKE '%amazon.%' OR url LIKE '%amzn.%');
  `,
  // v6: before v1.5.1 a page's reading time ("1 minute") could be saved as a price of $1. Those are
  // whole amounts up to 60 with no currency, on prices nobody typed in. The price check at start reads them again.
  `
  DELETE FROM price_history WHERE item_id IN (
    SELECT id FROM items WHERE url IS NOT NULL AND price_manual = 0 AND currency IS NULL AND price_cents % 100 = 0 AND price_cents <= 6000);
  UPDATE items SET price_cents = NULL, list_price_cents = CASE WHEN list_price_manual = 1 THEN list_price_cents ELSE NULL END
    WHERE url IS NOT NULL AND price_manual = 0 AND currency IS NULL AND price_cents % 100 = 0 AND price_cents <= 6000;
  `,
  // v7: which version of the Terms and Privacy Policy each person agreed to, and when.
  `
  CREATE TABLE IF NOT EXISTS terms_acceptances (
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    version     TEXT NOT NULL,
    accepted_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, version)
  );
  `,
  // v8: invites, and sites that already have accounts become invite only. The admin can open sign-ups again.
  `
  CREATE TABLE IF NOT EXISTS invites (
    id         TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    label      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  INSERT INTO settings (key, value) SELECT 'signups', 'closed' WHERE EXISTS (SELECT 1 FROM users)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value;
  `,
];

export const userCount = () => (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;

export function migrate() {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < migrations.length; v++) {
    db.transaction(() => {
      db.exec(migrations[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export type User = {
  id: string; email: string; display_name: string; password_hash: string; is_admin: number; created_at: number; disabled_at: number | null;
};

export function getSetting(key: string): string | null {
  return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
}
export function setSetting(key: string, value: string) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
/** New accounts need an invite unless the admin opened sign-ups (or SWIFTLIST_SIGNUPS=open set the default). */
export const signupsOpen = () => (getSetting("signups") ?? (/^(open|on|1|true)$/i.test(process.env.SWIFTLIST_SIGNUPS?.trim() ?? "") ? "open" : "closed")) === "open";
export type List = {
  id: string; owner_id: string; title: string; description: string; emoji: string;
  created_at: number; updated_at: number;
};
export type Item = {
  id: string; list_id: string; url: string | null; title: string; price_cents: number | null;
  list_price_cents: number | null; price_manual: number; list_price_manual: number; price_checked_at: number | null;
  currency: string | null; image_url: string | null; store_name: string | null; note: string;
  priority: number; quantity: number; position: number; fetch_status: "pending" | "ok" | "failed";
  created_at: number; updated_at: number;
};
export type Share = {
  id: string; list_id: string; token: string; role: "viewer" | "claimer";
  created_at: number; revoked_at: number | null;
};
