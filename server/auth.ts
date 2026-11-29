import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { db, type User } from "./db.js";

const SCRYPT: crypto.ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_COOKIE = "swiftlist_session";
const SESSION_DAYS = 30;

function scrypt(password: string, salt: Buffer, len: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, len, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return ["scrypt", salt.toString("base64"), key.toString("base64")].join(":");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, keyB64] = stored.split(":");
  if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const key = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return crypto.timingSafeEqual(key, expected);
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

export type PublicUser = { id: string; email: string; displayName: string; isAdmin: boolean };
type UserRow = Pick<User, "id" | "email" | "display_name" | "is_admin">;
export const toPublicUser = (u: UserRow): PublicUser =>
  ({ id: u.id, email: u.email, displayName: u.display_name, isAdmin: u.is_admin === 1 });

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
       WHERE s.id_hash = ? AND s.expires_at > ?`,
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

/** Tiny fixed-window rate limiter keyed by IP and user (fine for one self-hosted process). */
export function rateLimit(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip}:${req.user?.id ?? ""}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
      return next();
    }
    if (++entry.count > limit) return void res.status(429).json({ error: "Too many attempts. Try again in a minute." });
    next();
  };
}

export function cleanupExpired() {
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  db.prepare("DELETE FROM password_resets WHERE expires_at < ?").run(now);
}

export const resetUrl = (token: string) => `${config.publicUrl}/reset/${token}`;
