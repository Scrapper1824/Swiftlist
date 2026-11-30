import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { imagesDir } from "../config.js";
import { parseProduct, prettyHost, type ProductMeta } from "./parse.js";
import { looksLikeShopify, parseShopifyProduct, shopifyJsonUrl } from "./shopify.js";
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

  let meta: ProductMeta | null = null;
  let finalUrl = url;
  let html = "";
  let pageError: Error | null = null;
  try {
    const res = await safeFetch(url);
    finalUrl = res.url;
    if (res.status >= 400) throw new Error(`The store answered with an error (${res.status}).`);
    if (!/html|xml/i.test(res.contentType) && res.contentType) throw new Error("That link isn't a web page.");
    html = res.body.toString("utf8");
    meta = parseProduct(html, res.url);
  } catch (err) {
    pageError = err as Error;
  }

  // Shopify stores: the product JSON endpoint works even when the page is behind a bot check,
  // and it knows the price and picture of the exact variant in the link.
  const variant = new URL(url).searchParams.get("variant");
  const incomplete = !meta || meta.priceCents == null || !meta.imageUrl;
  const jsonUrl = shopifyJsonUrl(finalUrl) ?? shopifyJsonUrl(url);
  if (jsonUrl && (incomplete || (variant && looksLikeShopify(html)))) {
    const shop = await fetchShopify(jsonUrl, variant);
    if (shop) {
      const host = new URL(finalUrl).hostname;
      meta = {
        title: shop.title ?? meta?.title ?? null,
        priceCents: shop.priceCents ?? meta?.priceCents ?? null,
        currency: meta?.currency ?? shop.currency ?? null,
        imageUrl: shop.imageUrl ?? meta?.imageUrl ?? null,
        storeName: meta?.storeName ?? prettyHost(host),
      };
      if (meta.priceCents != null && !meta.currency) meta.currency = await shopifyCurrency(jsonUrl);
      if (meta.priceCents == null) meta.currency = null;
    }
  }

  if (!meta) throw pageError ?? new Error("Couldn't read that page.");
  cache.set(url, { at: Date.now(), meta });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return { ...meta, finalUrl };
}

async function fetchJson(url: string): Promise<unknown> {
  try {
    const res = await safeFetch(url, { accept: "application/json,text/javascript,*/*;q=0.5", maxBytes: 4_000_000 });
    if (res.status >= 400 || /html/i.test(res.contentType)) return null;
    return JSON.parse(res.body.toString("utf8"));
  } catch {
    return null;
  }
}

async function fetchShopify(jsonUrl: string, variant: string | null) {
  const shop = parseShopifyProduct(await fetchJson(jsonUrl), variant);
  return shop ? { ...shop, currency: null as string | null } : null;
}

/** The product JSON has no currency; the store's cart reports the one it prices in. */
async function shopifyCurrency(jsonUrl: string): Promise<string | null> {
  const cart = (await fetchJson(new URL("/cart.js", jsonUrl).toString())) as { currency?: unknown } | null;
  return typeof cart?.currency === "string" && /^[A-Z]{3}$/.test(cart.currency) ? cart.currency : null;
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
