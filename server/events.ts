import type { Response } from "express";

/**
 * In-process pub/sub for live updates over Server-Sent Events.
 * Owners and share viewers subscribe to a list; claim events only go to
 * share viewers so the owner never sees who is buying what.
 */
type Client = {
  res: Response;
  listId: string;
  audience: "owner" | "shared";
  name: string;
  userId: string | null;
  /** The share link a guest came in through, so revoking it can cut them off. */
  shareId?: string | null;
  /** Who opened the stream, for the per-address connection cap. */
  ip?: string;
};

const clients = new Set<Client>();
const perIp = new Map<string, number>();
// Live streams stay open, so cap them: one address can't hold the server's sockets hostage.
const MAX_PER_IP = 30;
const MAX_TOTAL = 2000;

function write(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function subscribe(client: Client) {
  const { res } = client;
  const ip = client.ip ?? "";
  if (clients.size >= MAX_TOTAL || (perIp.get(ip) ?? 0) >= MAX_PER_IP) {
    return void res.status(429).json({ error: "Too many open live connections. Close a few tabs and try again." });
  }
  perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 3000\n\n");
  clients.add(client);
  const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
  broadcastPresence(client.listId);
  res.on("close", () => {
    clearInterval(ping);
    clients.delete(client);
    const left = (perIp.get(ip) ?? 1) - 1;
    if (left > 0) perIp.set(ip, left);
    else perIp.delete(ip);
    broadcastPresence(client.listId);
  });
}

/** Ends live streams opened through a share link (when it is revoked) for a whole list (when it is deleted) or by a person (when their account is deleted). */
export function disconnect(match: { shareId?: string; listId?: string; userId?: string }) {
  for (const c of clients) {
    if ((match.shareId && c.shareId === match.shareId) || (match.listId && c.listId === match.listId)
      || (match.userId && c.userId === match.userId)) c.res.end();
  }
}

export function publish(listId: string, event: string, data: unknown, audience: "all" | "shared" = "all") {
  for (const c of clients) {
    if (c.listId !== listId) continue;
    if (audience === "shared" && c.audience !== "shared") continue;
    write(c.res, event, data);
  }
}

function broadcastPresence(listId: string) {
  const seen = new Map<string, string>();
  let guests = 0;
  for (const c of clients) {
    if (c.listId !== listId || c.audience !== "shared") continue;
    if (c.userId) seen.set(c.userId, c.name);
    else guests++;
  }
  const viewers = [...seen.values()];
  publish(listId, "presence", { viewers, guests });
}
