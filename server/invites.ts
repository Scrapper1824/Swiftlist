import crypto from "node:crypto";
import { randomToken, sha256 } from "./auth.js";
import { config } from "./config.js";
import { db } from "./db.js";

/** Invites: a link the admin sends to one person. It makes one account, then it's gone. */
const INVITE_DAYS = 7;

export type Invite = { id: string; label: string; createdAt: number; expiresAt: number };

/** The link is only known here, once. The database keeps a hash, so a leaked backup holds no working invites. */
export function createInvite(label: string): { invite: Invite; url: string } {
  const token = randomToken();
  const now = Date.now();
  const invite = { id: crypto.randomUUID(), label, createdAt: now, expiresAt: now + INVITE_DAYS * 86_400_000 };
  db.prepare("INSERT INTO invites (id, token_hash, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(invite.id, sha256(token), label, invite.createdAt, invite.expiresAt);
  return { invite, url: `${config.publicUrl}/invite/${token}` };
}

export const listInvites = () =>
  db.prepare("SELECT id, label, created_at AS createdAt, expires_at AS expiresAt FROM invites WHERE expires_at > ? ORDER BY created_at DESC")
    .all(Date.now()) as Invite[];

export const cancelInvite = (id: string) => db.prepare("DELETE FROM invites WHERE id = ?").run(id).changes === 1;

export const inviteWorks = (token: string) =>
  db.prepare("SELECT 1 FROM invites WHERE token_hash = ? AND expires_at > ?").get(sha256(token), Date.now()) !== undefined;

/** Uses up an invite. Returns false when it was already used, cancelled or has expired. */
export const useInvite = (token: string) =>
  db.prepare("DELETE FROM invites WHERE token_hash = ? AND expires_at > ?").run(sha256(token), Date.now()).changes === 1;
