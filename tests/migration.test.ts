import { expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATA_DIR = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "swiftlist-test-"));
});
const { db, migrate } = await import("../server/db");

it("clears reading times saved as prices, and nothing else", () => {
  migrate();
  db.exec("INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES ('U', 'a@b.c', 'A', 'x', 0)");
  db.exec("INSERT INTO lists (id, owner_id, title, created_at, updated_at) VALUES ('L', 'U', 'Hunting', 0, 0)");
  const add = (id: string, cents: number, currency: string | null, manual = 0) => {
    db.prepare(`INSERT INTO items (id, list_id, url, title, price_cents, currency, price_manual, position, fetch_status, created_at, updated_at)
      VALUES (?, 'L', 'https://shop.example.com/x', 'X', ?, ?, ?, 0, 'ok', 0, 0)`).run(id, cents, currency, manual);
    db.prepare("INSERT INTO price_history (item_id, price_cents, checked_at) VALUES (?, ?, 0)").run(id, cents);
  };
  add("bad", 100, null);
  add("usd", 100, "USD");
  add("typed", 100, null, 1);
  add("cents", 834, null);
  db.pragma("user_version = 5");
  migrate();
  expect(db.prepare("SELECT id, price_cents AS c FROM items ORDER BY id").all()).toEqual([
    { id: "bad", c: null }, { id: "cents", c: 834 }, { id: "typed", c: 100 }, { id: "usd", c: 100 },
  ]);
  expect(db.prepare("SELECT item_id AS i FROM price_history ORDER BY i").all()).toEqual([{ i: "cents" }, { i: "typed" }, { i: "usd" }]);
});
