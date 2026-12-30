import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  counter, createSession, destroySession, hashPassword, needsRehash, randomToken, rateLimit, requireUser, resetUrl, sha256, toPublicUser,
  verifyPassword,
} from "../auth.js";
import { config } from "../config.js";
import { db, signupsOpen, userCount, type User } from "../db.js";
import { inviteWorks, useInvite } from "../invites.js";
import { acceptTerms } from "../legal.js";
import { sendPasswordReset } from "../mail.js";

export const authRouter = Router();
const limiter = rateLimit(10, 60_000);
// Per-account brake on top of the per-address one, so guessing from many addresses stays slow too.
const loginFailures = counter(10, 15 * 60_000);
const forgotPerEmail = counter(3, 60 * 60_000);
// New accounts: a few per address per hour, and a ceiling for the whole site so a botnet can't flood it.
const signupsPerIp = counter(5, 60 * 60_000);
const signupsSiteWide = counter(Math.max(1, config.limits.signupsPerHour), 60 * 60_000);

const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(200);
const password = z.string().min(8, "Use at least 8 characters.").max(200);
const displayName = z.string().trim().min(1, "Tell us your name.").max(60);

authRouter.get("/me", (req, res) => {
  res.json({ user: req.user ?? null });
});

/** Tells the web app whether this is a fresh install that still needs its admin account. */
authRouter.get("/setup", (_req, res) => {
  res.json({ needsSetup: userCount() === 0, signupsOpen: signupsOpen() });
});

const INVITE_GONE = "This invite has expired or was already used. Ask for a new one.";

/** Lets the invite page say right away when a link no longer works. */
authRouter.get("/invites/:token", (req, res) => {
  if (!inviteWorks(String(req.params.token))) return void res.status(404).json({ error: INVITE_GONE });
  res.json({ ok: true });
});

async function createUser(body: { email: string; password: string; displayName: string; invite?: string }, isAdmin: boolean) {
  const id = crypto.randomUUID();
  const hash = await hashPassword(body.password);
  // Check and insert in one transaction so two first-run requests can't both become admin.
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(body.email)) return { error: "An account with that email already exists." };
    if (isAdmin && userCount() > 0) return { error: "Swiftlist is already set up. Sign in instead." };
    // In the same transaction as the new account, so one invite can never make two.
    const invited = !!body.invite && useInvite(body.invite);
    if (!isAdmin && !invited && !signupsOpen()) return { error: INVITE_GONE };
    db.prepare("INSERT INTO users (id, email, password_hash, display_name, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, body.email, hash, body.displayName, isAdmin ? 1 : 0, Date.now());
    if (!isAdmin) acceptTerms(id);
    return { user: toPublicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User) };
  })();
}

authRouter.post("/setup", limiter, async (req, res) => {
  const body = z.object({ email, password, displayName }).parse(req.body);
  const r = await createUser(body, true);
  if ("error" in r) return void res.status(409).json({ error: r.error });
  createSession(res, req, r.user.id);
  res.status(201).json({ user: r.user });
});

authRouter.post("/auth/signup", limiter, async (req, res) => {
  if (userCount() === 0) return void res.status(409).json({ error: "Finish setting up Swiftlist first.", needsSetup: true });
  const invite = typeof req.body?.invite === "string" && req.body.invite ? req.body.invite as string : undefined;
  if (!signupsOpen() && !(invite && inviteWorks(invite))) {
    const error = invite ? INVITE_GONE : "This Swiftlist is invite only. Ask the person who runs it for an invite.";
    return void res.status(403).json({ error, code: "signups-closed" });
  }
  // A hidden form field people never see. Bots that fill in every box give themselves away.
  if (typeof req.body?.website === "string" && req.body.website.trim()) {
    return void res.status(400).json({ error: "Check the form and try again." });
  }
  if (config.limits.maxUsers > 0 && userCount() >= config.limits.maxUsers) {
    return void res.status(403).json({ error: "This Swiftlist is full right now. Ask the person who runs it.", code: "signups-closed" });
  }
  if (!signupsPerIp.hit(req.ip ?? "") || !signupsSiteWide.hit("all")) {
    res.setHeader("Retry-After", "3600");
    return void res.status(429).json({ error: "Too many new accounts right now. Try again in an hour." });
  }
  const agree = z.literal(true, "Confirm your age and agree to the Terms and Privacy Policy to make an account.");
  const body = z.object({ email, password, displayName, agree }).parse(req.body);
  const r = await createUser({ ...body, invite }, false);
  if ("error" in r) return void res.status(409).json({ error: r.error });
  createSession(res, req, r.user.id);
  res.status(201).json({ user: r.user });
});

authRouter.post("/auth/login", limiter, async (req, res) => {
  const body = z.object({ email, password: z.string().max(200) }).parse(req.body);
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(body.email) as User | undefined;
  if (!loginFailures.hit(body.email)) {
    res.setHeader("Retry-After", "900");
    return void res.status(429).json({ error: "Too many tries for this account. Wait 15 minutes, or reset your password." });
  }
  // Always run a hash so response time doesn't reveal whether the email exists.
  const ok = user ? await verifyPassword(body.password, user.password_hash) : (await hashPassword(body.password), false);
  if (!user || !ok) return void res.status(401).json({ error: "That email and password don't match." });
  if (user.disabled_at) return void res.status(403).json({ error: "This account has been turned off. Ask the person who runs this Swiftlist." });
  loginFailures.clear(body.email);
  if (needsRehash(user.password_hash)) {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(body.password), user.id);
  }
  createSession(res, req, user.id);
  res.json({ user: toPublicUser(user) });
});

authRouter.post("/auth/logout", (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

authRouter.patch("/me", requireUser, (req, res) => {
  const body = z.object({ displayName }).parse(req.body);
  db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(body.displayName, req.user!.id);
  res.json({ user: { ...req.user!, displayName: body.displayName } });
});

authRouter.post("/auth/password", requireUser, limiter, async (req, res) => {
  const body = z.object({ current: z.string().max(200), next: password }).parse(req.body);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user!.id) as User;
  if (!(await verifyPassword(body.current, user.password_hash))) {
    return void res.status(400).json({ error: "Your current password isn't right." });
  }
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(body.next), user.id);
  // Sign out everywhere else and void any reset links still in someone's inbox.
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
  db.prepare("DELETE FROM password_resets WHERE user_id = ?").run(user.id);
  createSession(res, req, user.id);
  res.json({ ok: true });
});

authRouter.post("/auth/forgot", limiter, async (req, res) => {
  const body = z.object({ email }).parse(req.body);
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(body.email) as User | undefined;
  if (user && !user.disabled_at && forgotPerEmail.hit(user.email)) {
    const token = randomToken();
    db.prepare("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .run(sha256(token), user.id, Date.now() + 3600_000);
    // Don't wait for the mail server: a slower answer would give away that the account exists.
    void sendPasswordReset(user.email, resetUrl(token)).catch((e) => console.error("[swiftlist] mail failed", e));
  }
  // Same answer either way so this can't be used to discover accounts.
  res.json({ ok: true });
});

authRouter.post("/auth/reset", limiter, async (req, res) => {
  const body = z.object({ token: z.string().min(10).max(200), password }).parse(req.body);
  const row = db.prepare(
    "SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
  ).get(sha256(body.token), Date.now()) as { user_id: string; token_hash: string } | undefined;
  if (!row) return void res.status(400).json({ error: "This reset link has expired. Ask for a new one." });
  const hash = await hashPassword(body.password);
  // Use up the link, set the password and sign out everywhere in one step. Only the request that
  // actually used the link gets through, even if it is opened twice at the same moment.
  const used = db.transaction(() => {
    const r = db.prepare("UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").run(Date.now(), row.token_hash);
    if (r.changes !== 1) return false;
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, row.user_id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(row.user_id);
    db.prepare("DELETE FROM password_resets WHERE user_id = ? AND token_hash != ?").run(row.user_id, row.token_hash);
    return true;
  }).immediate();
  if (!used) return void res.status(400).json({ error: "This reset link has expired. Ask for a new one." });
  loginFailures.clear((db.prepare("SELECT email FROM users WHERE id = ?").get(row.user_id) as { email: string }).email);
  createSession(res, req, row.user_id);
  res.json({ ok: true });
});
