import fs from "node:fs";
import path from "node:path";
import { imagesDir } from "./config.js";
import { db } from "./db.js";

/** The saved pictures used by a person's lists, one list, or one item. Read this before deleting them. */
export function savedImages(where: { userId: string } | { listId: string } | { itemId: string }): string[] {
  const [sql, id] = "userId" in where ? ["list_id IN (SELECT id FROM lists WHERE owner_id = ?)", where.userId]
    : "listId" in where ? ["list_id = ?", where.listId] : ["id = ?", where.itemId];
  return (db.prepare(`SELECT DISTINCT image_url AS u FROM items WHERE image_url LIKE '/images/%' AND ${sql}`).all(id) as { u: string }[]).map((r) => r.u);
}

/** Deletes saved pictures that no item uses any more. The same picture can be on several people's lists, so it stays until the last one goes. */
export function removeUnusedImages(urls: string[]) {
  const used = db.prepare("SELECT 1 FROM items WHERE image_url = ? LIMIT 1");
  for (const url of urls) {
    // Item pictures can be typed in, so only names Swiftlist itself makes may ever reach the file system.
    const name = /^\/images\/([a-f0-9]{32}\.(?:jpg|png|webp|gif|avif))$/.exec(url)?.[1];
    if (name && !used.get(url)) fs.rm(path.join(imagesDir, name), { force: true }, () => {});
  }
}
