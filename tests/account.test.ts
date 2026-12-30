import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import cookieParser from "cookie-parser";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATA_DIR = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "swiftlist-test-"));
});
const { db, migrate, setSetting } = await import("../server/db");
const { csrfGuard, loadUser } = await import("../server/auth");
const { authRouter } = await import("../server/routes/auth");
const { accountRouter } = await import("../server/routes/account");
const { imagesDir } = await import("../server/config");
const { LEGAL_VERSION } = await import("../server/legal");

let server: http.Server;
let base = "";
beforeAll(async () => {
  migrate();
  const app = express();
  app.use(cookieParser(), loadUser, csrfGuard, express.json(), authRouter, accountRouter);
  app.use((err: { issues?: { message: string }[] }, _q: express.Request, res: express.Response, _n: express.NextFunction) =>
    void res.status(err.issues ? 400 : 500).json({ error: err.issues?.[0].message ?? String(err) }));
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.on("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

async function call(method: string, path: string, body?: unknown, cookie = "") {
  const res = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json", "X-Swiftlist": "1", cookie }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text), cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const pw = "correct horse";

describe("accounts and the legal pages", () => {
  let admin = "";
  let kit = "";
  let kitId = "";

  it("needs agreement to sign up, and records it", async () => {
    admin = (await call("POST", "/setup", { email: "boss@x.co", password: pw, displayName: "Boss" })).cookie;
    setSetting("signups", "open");
    const form = { email: "kit@x.co", password: pw, displayName: "Kit" };
    expect((await call("POST", "/auth/signup", form)).status).toBe(400);
    expect((await call("POST", "/auth/signup", { ...form, agree: false })).json.error).toMatch(/agree/);
    expect(count("users")).toBe(1);
    const ok = await call("POST", "/auth/signup", { ...form, agree: true });
    expect(ok.json.user.needsTerms).toBe(false);
    kit = ok.cookie;
    kitId = ok.json.user.id;
    expect(db.prepare("SELECT version FROM terms_acceptances WHERE user_id = ?").get(kitId)).toEqual({ version: LEGAL_VERSION });
  });

  it("asks people who joined earlier to agree, but not the admin", async () => {
    db.prepare("DELETE FROM terms_acceptances").run();
    expect((await call("GET", "/me", undefined, admin)).json.user.needsTerms).toBe(false);
    expect((await call("GET", "/me", undefined, kit)).json.user.needsTerms).toBe(true);
    expect((await call("POST", "/me/terms", {}, kit)).json.user.needsTerms).toBe(false);
    expect((await call("GET", "/me", undefined, kit)).json.user.needsTerms).toBe(false);
  });

  it("lets only the admin set the public contact details", async () => {
    const d = { operatorName: "Fox Den", contactEmail: "hi@x.co", location: "Ohio, USA", postalAddress: "", phone: "" };
    expect((await call("PUT", "/admin/legal", d, kit)).status).toBe(403);
    expect((await call("PUT", "/admin/legal", { ...d, contactEmail: "nope" }, admin)).status).toBe(400);
    expect((await call("GET", "/legal")).json).toMatchObject({ operatorName: "", contactEmail: "" });
    expect((await call("PUT", "/admin/legal", d, admin)).status).toBe(200);
    expect((await call("GET", "/legal")).json).toEqual({ version: LEGAL_VERSION, sendsEmail: false, ...d });
  });

  it("exports a person's own data without spoiling gifts or leaking secrets", async () => {
    const adminId = (await call("GET", "/me", undefined, admin)).json.user.id;
    for (const [l, owner] of [["LK", kitId], ["LB", adminId]]) {
      db.prepare("INSERT INTO lists (id, owner_id, title, created_at, updated_at) VALUES (?, ?, ?, 0, 0)").run(l, owner, `List ${l}`);
      db.prepare("INSERT INTO items (id, list_id, title, note, position, created_at, updated_at) VALUES (?, ?, ?, 'size 10', 0, 0, 0)").run(`I${l}`, l, `Item ${l}`);
      db.prepare("INSERT INTO shares (id, list_id, token, role, created_at) VALUES (?, ?, ?, 'claimer', 0)").run(`S${l}`, l, `tok-${l}`);
    }
    db.prepare("INSERT INTO claims (item_id, user_id, created_at) VALUES ('ILK', ?, 0), ('ILB', ?, 0)").run(adminId, kitId);
    db.prepare("INSERT INTO list_members (share_id, user_id, joined_at) VALUES ('SLB', ?, 0)").run(kitId);
    const r = await call("GET", "/me/export", undefined, kit);
    expect(r.json.account.email).toBe("kit@x.co");
    expect(r.json.lists).toHaveLength(1);
    expect(r.json.lists[0].items[0]).toMatchObject({ title: "Item LK", note: "size 10" });
    expect(r.json.giftsYouMarked).toMatchObject([{ item: "Item LB" }]);
    expect(r.json.listsSharedWithYou).toMatchObject([{ list: "List LB", owner: "Boss" }]);
    for (const secret of ["scrypt2", "boss@x.co", "tok-LB"]) expect(r.text).not.toContain(secret);
    expect((await call("GET", "/me/export")).status).toBe(401);
  });

  it("deletes an account and everything in it, only with the right password", async () => {
    // One picture only Kit uses, one Boss also has, and a typed-in path that must never reach the disk.
    const [own, both] = ["a", "b"].map((c) => `${c.repeat(32)}.png`);
    const outside = `${imagesDir}/../keep.png`;
    for (const f of [`${imagesDir}/${own}`, `${imagesDir}/${both}`, outside]) fs.writeFileSync(f, "x");
    const add = db.prepare("INSERT INTO items (id, list_id, image_url, position, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)");
    add.run("p1", "LK", `/images/${own}`);
    add.run("p2", "LK", `/images/${both}`);
    add.run("p3", "LB", `/images/${both}`);
    add.run("p4", "LK", "/images/../keep.png");
    expect((await call("DELETE", "/me", { password: "wrong" }, kit)).status).toBe(400);
    expect((await call("DELETE", "/me", { password: pw }, admin)).status).toBe(403);
    expect(count("users")).toBe(2);
    expect((await call("DELETE", "/me", { password: pw }, kit)).status).toBe(200);
    expect((await call("GET", "/me", undefined, kit)).json.user).toBeNull();
    expect(count("users")).toBe(1);
    expect(db.prepare("SELECT id FROM lists").all()).toEqual([{ id: "LB" }]);
    for (const t of ["claims", "list_members", "terms_acceptances"]) expect(count(t)).toBe(0);
    expect(count("sessions")).toBe(1);
    await vi.waitFor(() => expect(fs.existsSync(`${imagesDir}/${own}`)).toBe(false));
    expect(fs.existsSync(`${imagesDir}/${both}`)).toBe(true);
    expect(fs.existsSync(outside)).toBe(true);
  });
});
