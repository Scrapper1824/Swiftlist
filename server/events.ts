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
};

const clients = new Set<Client>();

function write(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function subscribe(client: Client) {
  const { res } = client;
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
    broadcastPresence(client.listId);
  });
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
