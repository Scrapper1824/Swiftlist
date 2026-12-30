import http from "node:http";
import type { AddressInfo } from "node:net";
import cookieParser from "cookie-parser";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATA_DIR = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "swiftlist-test-"));
});
const { db, getSetting, migrate } = await import("../server/db");
const { csrfGuard, loadUser } = await import("../server/auth");
const { authRouter } = await import("../server/routes/auth");
const { adminRouter } = await import("../server/routes/admin");

let server: http.Server;
let base = "";
beforeAll(async () => {
  migrate();
  const app = express();
  app.use(cookieParser(), loadUser, csrfGuard, express.json(), authRouter, adminRouter);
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

describe("invite-only sign-ups", () => {
  let admin = "";
  const form = (name: string) => ({ email: `${name}@x.co`, password: pw, displayName: name, agree: true });
  const invite = async (label = "") => {
    const r = await call("POST", "/admin/invites", { label }, admin);
    return { id: r.json.invite.id as string, token: (r.json.url as string).split("/invite/")[1] };
  };
  beforeAll(async () => { admin = (await call("POST", "/setup", form("boss"))).cookie; });

  it("turns away sign-ups without a working invite", async () => {
    expect((await call("GET", "/setup")).json.signupsOpen).toBe(false);
    expect((await call("POST", "/auth/signup", form("kit"))).json.error).toMatch(/invite only/);
    expect((await call("POST", "/auth/signup", { ...form("kit"), invite: "made-up" })).status).toBe(403);
    expect(count("users")).toBe(1);
  });

  it("makes exactly one account per invite, even when used twice at once", async () => {
    const { token } = await invite("Kit");
    expect(JSON.stringify(db.prepare("SELECT * FROM invites").all())).not.toContain(token);
    expect((await call("GET", `/invites/${token}`)).status).toBe(200);
    const tries = await Promise.all(["kit", "kat"].map((n) => call("POST", "/auth/signup", { ...form(n), invite: token })));
    expect(tries.map((t) => t.status).sort()).toEqual([201, 409]);
    expect(count("users")).toBe(2);
    expect((await call("GET", `/invites/${token}`)).status).toBe(404);
  });

  it("keeps the invite when the sign-up fails", async () => {
    const { token } = await invite();
    expect((await call("POST", "/auth/signup", { ...form("boss"), invite: token })).status).toBe(409);
    expect((await call("GET", `/invites/${token}`)).status).toBe(200);
  });

  it("refuses cancelled and expired invites", async () => {
    const [a, b] = [await invite(), await invite()];
    expect((await call("DELETE", `/admin/invites/${a.id}`, undefined, admin)).status).toBe(200);
    db.prepare("UPDATE invites SET expires_at = 1 WHERE id = ?").run(b.id);
    for (const { token } of [a, b]) expect((await call("POST", "/auth/signup", { ...form("fox"), invite: token })).status).toBe(403);
    expect(count("users")).toBe(2);
  });

  it("lets only the admin make, see and cancel invites", async () => {
    const { token, id } = await invite();
    const member = (await call("POST", "/auth/signup", { ...form("mem"), invite: token })).cookie;
    for (const [who, status] of [[member, 403], ["", 401]] as const) {
      expect((await call("POST", "/admin/invites", { label: "x" }, who)).status).toBe(status);
      expect((await call("GET", "/admin/invites", undefined, who)).status).toBe(status);
      expect((await call("DELETE", `/admin/invites/${id}`, undefined, who)).status).toBe(status);
    }
  });

  it("switches a site that was open to invite only when it updates", () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('signups', 'open')").run();
    db.pragma("user_version = 7");
    migrate();
    expect(getSetting("signups")).toBe("closed");
  });
});
