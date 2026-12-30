import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { db, type User } from "./db.js";
import { hasAcceptedTerms } from "./legal.js";

// scrypt at OWASP's recommended cost (N=2^15, r=8, p=3: about 32 MB and ~100 ms per hash).
// Hashes store their own cost, so it can be raised later; older hashes are upgraded at sign-in.
const COST = { N: 2 ** 15, r: 8, p: 3 };
const LEGACY_COST = { N: 2 ** 15, r: 8, p: 1 };
const SESSION_COOKIE = "swiftlist_session";
const SESSION_DAYS = 30;

function scrypt(password: string, salt: Buffer, len: number, cost: { N: number; r: number; p: number }): Promise<Buffer> {
  const opts: crypto.ScryptOptions = { ...cost, maxmem: 128 * cost.N * cost.r + 16 * 1024 * 1024 };
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, COST);
  return ["scrypt2", COST.N, COST.r, COST.p, salt.toString("base64"), key.toString("base64")].join(":");
}

function parseHash(stored: string) {
  const parts = stored.split(":");
  if (parts[0] === "scrypt" && parts.length === 3) return { cost: LEGACY_COST, salt: parts[1], key: parts[2] };
  if (parts[0] === "scrypt2" && parts.length === 6) {
    const [N, r, p] = parts.slice(1, 4).map(Number);
    // Refuse silly costs from a tampered database row rather than burning CPU or memory on them.
    if (!(N >= 2 ** 14 && N <= 2 ** 20 && (N & (N - 1)) === 0 && r >= 8 && r <= 16 && p >= 1 && p <= 16)) return null;
    return { cost: { N, r, p }, salt: parts[4], key: parts[5] };
  }
  return null;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const h = parseHash(stored);
  if (!h) return false;
  const expected = Buffer.from(h.key, "base64");
  if (expected.length < 32) return false;
  const key = await scrypt(password, Buffer.from(h.salt, "base64"), expected.length, h.cost);
  return crypto.timingSafeEqual(key, expected);
}

/** True when a stored hash uses an older scheme or a lower cost than new hashes do. */
export function needsRehash(stored: string): boolean {
  const h = parseHash(stored);
  return !h || h.cost.N < COST.N || h.cost.r < COST.r || h.cost.p < COST.p;
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export function createSession(res: Response, req: Request, userId: string) {
  const token = randomToken();
  const now = Date.now();
  db.prepare("INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .run(sha256(token), userId, now + SESSION_DAYS * 86_400_000, now);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.secure,
    maxAge: SESSION_DAYS * 86_400_000,
    path: "/",
  });
}

export function destroySession(req: Request, res: Response) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(sha256(token));
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

export type PublicUser = { id: string; email: string; displayName: string; isAdmin: boolean; needsTerms: boolean };
type UserRow = Pick<User, "id" | "email" | "display_name" | "is_admin">;
export const toPublicUser = (u: UserRow): PublicUser =>
  ({
    id: u.id, email: u.email, displayName: u.display_name, isAdmin: u.is_admin === 1,
    // The admin runs the site, so there is no agreement to ask them for.
    needsTerms: u.is_admin !== 1 && !hasAcceptedTerms(u.id),
  });

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: PublicUser }
  }
}

/** Attaches req.user when a valid session cookie is present. */
export function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) {
    const row = db.prepare(
      `SELECT u.id, u.email, u.display_name, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id_hash = ? AND s.expires_at > ? AND u.disabled_at IS NULL`,
    ).get(sha256(token), Date.now()) as UserRow | undefined;
    if (row) req.user = toPublicUser(row);
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ error: "Please sign in." });
  if (!req.user.isAdmin) return void res.status(403).json({ error: "Only the admin can do that." });
  next();
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ error: "Please sign in." });
  next();
}

/**
 * CSRF guard: state-changing requests must carry a custom header, which a
 * cross-site form or image cannot set. Combined with SameSite=Lax cookies.
 */
export function csrfGuard(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.get("x-swiftlist") !== "1") return void res.status(403).json({ error: "Bad request origin." });
  next();
}

/** Fixed-window counter: `hit(key)` returns false once `key` has used up `limit` tries in the window. */
export function counter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; reset: number }>();
  return {
    hit(key: string): boolean {
      const now = Date.now();
      const entry = hits.get(key);
      if (!entry || entry.reset < now) {
        hits.set(key, { count: 1, reset: now + windowMs });
        if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
        return true;
      }
      return ++entry.count <= limit;
    },
    clear(key: string) {
      hits.delete(key);
    },
  };
}

/** Tiny fixed-window rate limiter keyed by IP and user (fine for one self-hosted process). */
export function rateLimit(limit: number, windowMs: number) {
  const c = counter(limit, windowMs);
  return (req: Request, res: Response, next: NextFunction) => {
    if (!c.hit(`${req.ip}:${req.user?.id ?? ""}`)) {
      res.setHeader("Retry-After", String(Math.ceil(windowMs / 1000)));
      return void res.status(429).json({ error: "Too many attempts. Try again in a minute." });
    }
    next();
  };
}

export function cleanupExpired() {
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  db.prepare("DELETE FROM password_resets WHERE expires_at < ?").run(now);
  db.prepare("DELETE FROM invites WHERE expires_at < ?").run(now);
}

export const resetUrl = (token: string) => `${config.publicUrl}/reset/${token}`;
