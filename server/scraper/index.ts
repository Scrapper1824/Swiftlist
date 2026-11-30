import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { imagesDir } from "../config.js";
import { parseProduct, type ProductMeta } from "./parse.js";
import { safeFetch } from "./safeFetch.js";

const cache = new Map<string, { at: number; meta: ProductMeta }>();
const TTL = 24 * 3600_000;

export function normalizeUrl(raw: string): string {
  const u = new URL(raw.trim());
  u.hash = "";
  for (const p of [...u.searchParams.keys()]) {
    if (/^(utm_|fbclid|gclid|mc_|ref_?$|tag$|psc$|_encoding$)/i.test(p)) u.searchParams.delete(p);
  }
  return u.toString();
}

export async function scrapeProduct(rawUrl: string): Promise<ProductMeta & { finalUrl: string }> {
  const url = normalizeUrl(rawUrl);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL) return { ...hit.meta, finalUrl: url };

  const res = await safeFetch(url);
  if (res.status >= 400) throw new Error(`The store answered with an error (${res.status}).`);
  if (!/html|xml/i.test(res.contentType) && res.contentType) throw new Error("That link isn't a web page.");
  const meta = parseProduct(res.body.toString("utf8"), res.url);
  cache.set(url, { at: Date.now(), meta });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return { ...meta, finalUrl: res.url };
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
};

/** Downloads a product image into the data folder so lists never show broken hotlinks. */
export async function cacheImage(imageUrl: string): Promise<string | null> {
  try {
    const res = await safeFetch(imageUrl, { maxBytes: 6_000_000, accept: "image/avif,image/webp,image/*,*/*;q=0.5" });
    const type = res.contentType.split(";")[0].trim().toLowerCase();
    const ext = EXT[type];
    if (res.status >= 400 || !ext || res.body.length < 200) return null;
    const name = `${crypto.createHash("sha256").update(res.body).digest("hex").slice(0, 32)}.${ext}`;
    await fs.writeFile(path.join(imagesDir, name), res.body);
    return `/images/${name}`;
  } catch {
    return null;
  }
}

/** Stores a picture that came inline in a saved page (data:image/...;base64) and returns its local path. */
export async function saveDataImage(dataUri: string): Promise<string | null> {
  const m = dataUri.match(/^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  const ext = m && EXT[m[1].toLowerCase()];
  if (!m || !ext) return null;
  const body = Buffer.from(m[2], "base64");
  if (body.length < 200 || body.length > 6_000_000) return null;
  const name = `${crypto.createHash("sha256").update(body).digest("hex").slice(0, 32)}.${ext}`;
  try {
    await fs.writeFile(path.join(imagesDir, name), body);
    return `/images/${name}`;
  } catch {
    return null;
  }
}
