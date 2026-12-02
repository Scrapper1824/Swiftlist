import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { imagesDir } from "../config.js";
import { onlyIfHigher, parseProduct, prettyHost, type ProductMeta } from "./parse.js";
import { browserFetch } from "./browser.js";
import { looksLikeShopify, parseShopifyProduct, shopifyActiveCurrency, shopifyJsonUrl } from "./shopify.js";
import { safeFetch } from "./safeFetch.js";

const cache = new Map<string, { at: number; meta: ProductMeta }>();
const TTL = 24 * 3600_000;

export function normalizeUrl(raw: string): string {
  const u = new URL(raw.trim());
  u.hash = "";
  for (const p of [...u.searchParams.keys()]) {
    if (/^(utm_|fbclid|gclid|mc_|ref_?$|tag$|psc$|_encoding$|__shopify_bv)/i.test(p)) u.searchParams.delete(p);
  }
  return u.toString();
}

/** A "was" price from one source, kept only when it belongs to the price we ended up with. */
const listFor = (price: number | null, ...sources: (Partial<ProductMeta> | null | undefined)[]) => {
  for (const src of sources) if (src && src.priceCents === price && src.listPriceCents) return onlyIfHigher(src.listPriceCents, price);
  return null;
};

/** `fresh` skips the 24-hour cache, for the daily price check. */
export async function scrapeProduct(rawUrl: string, opts: { fresh?: boolean } = {}): Promise<ProductMeta & { finalUrl: string }> {
  const url = normalizeUrl(rawUrl);
  const hit = cache.get(url);
  if (!opts.fresh && hit && Date.now() - hit.at < TTL) return { ...hit.meta, finalUrl: url };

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
  // The currency the store shows this visitor, which can differ from the one in its price tags.
  const active = html ? shopifyActiveCurrency(html) : null;
  const converted = Boolean(active && meta?.currency && active !== meta.currency);
  if (jsonUrl && (incomplete || converted || (variant && looksLikeShopify(html)))) {
    const shop = await fetchShopify(jsonUrl, variant);
    if (shop) {
      const host = new URL(finalUrl).hostname;
      const store = meta ? null : await shopifyStore(jsonUrl);
      const priceCents = shop.priceCents ?? meta?.priceCents ?? null;
      meta = {
        title: shop.title ?? meta?.title ?? null,
        priceCents,
        listPriceCents: listFor(priceCents, shop, meta),
        // Product JSON prices are in the visitor's currency, not always the shop's own.
        currency: shop.priceCents != null
          ? active ?? (await shopifyCartCurrency(jsonUrl)) ?? meta?.currency ?? store?.currency ?? null
          : meta?.currency ?? store?.currency ?? null,
        imageUrl: shop.imageUrl ?? meta?.imageUrl ?? null,
        storeName: meta?.storeName ?? store?.name ?? prettyHost(host),
      };
      if (meta.priceCents == null) meta.currency = null;
    }
  }

  // Still blocked or thin: open the link in a hidden browser, like a person would.
  if (!meta || meta.priceCents == null || !meta.imageUrl) {
    const viaBrowser = await fromBrowser(url, jsonUrl, variant);
    if (viaBrowser) {
      finalUrl = viaBrowser.finalUrl;
      const priceCents = viaBrowser.priceCents ?? meta?.priceCents ?? null;
      meta = {
        title: viaBrowser.title ?? meta?.title ?? null,
        priceCents,
        listPriceCents: listFor(priceCents, viaBrowser, meta),
        currency: viaBrowser.priceCents != null ? viaBrowser.currency : meta?.currency ?? null,
        imageUrl: viaBrowser.imageUrl ?? meta?.imageUrl ?? null,
        storeName: meta?.storeName ?? viaBrowser.storeName,
      };
      if (meta.priceCents != null && !meta.currency && jsonUrl) {
        meta.currency = (await shopifyCartCurrency(jsonUrl)) ?? (await shopifyStore(jsonUrl)).currency;
      }
      if (meta.priceCents == null) meta.currency = null;
    }
  }

  if (!meta) {
    // Blocked everywhere: still give the item a readable name and the store's real name.
    const err = new ScrapeError(pageError?.message ?? "Couldn't read that page.");
    err.partial = {
      title: guessTitle(url),
      storeName: jsonUrl ? (await shopifyStore(jsonUrl)).name : null,
    };
    throw err;
  }
  cache.set(url, { at: Date.now(), meta });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return { ...meta, finalUrl: normalizeUrl(finalUrl) };
}

async function fromBrowser(url: string, jsonUrl: string | null, variant: string | null) {
  const page = await browserFetch(url, jsonUrl ? new URL(jsonUrl).pathname : null);
  if (!page) return null;
  const parsed = parseProduct(page.html, page.url);
  const shop = parseShopifyProduct(page.productJson, variant);
  // A bot-check page that never let us through has no product details, only its own <title>.
  const real = shop || parsed.priceCents != null || parsed.imageUrl;
  if (!real) return null;
  return {
    finalUrl: page.url,
    title: shop?.title ?? parsed.title,
    priceCents: shop?.priceCents ?? parsed.priceCents,
    listPriceCents: shop?.priceCents != null ? shop.listPriceCents ?? null : parsed.listPriceCents,
    // The product JSON is in the currency the page shows, which the page names in Shopify.currency.
    currency: shop?.priceCents != null ? shopifyActiveCurrency(page.html) ?? parsed.currency : parsed.currency,
    imageUrl: shop?.imageUrl ?? parsed.imageUrl,
    storeName: parsed.storeName,
  };
}

/** Thrown when a link can't be read; `partial` holds whatever could still be worked out. */
export class ScrapeError extends Error {
  partial: { title: string | null; storeName: string | null } = { title: null, storeName: null };
}

/** A readable name from a product link's address, for when the store shares nothing. */
export function guessTitle(url: string): string | null {
  const handle = shopifyJsonUrl(url)?.match(/\/products\/([^/]+)\.js$/)?.[1];
  return handle ? titleFromHandle(handle) : null;
}

/** "gaggia-classic-e24" -> "Gaggia Classic E24" */
export function titleFromHandle(handle: string): string | null {
  let text = handle;
  try {
    text = decodeURIComponent(handle);
  } catch {
    /* keep as is */
  }
  const words = text.split(/[-_+\s]+/).filter(Boolean);
  if (!words.length) return null;
  return words
    .map((w) => (/\d/.test(w) && w.length <= 6 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ")
    .slice(0, 300);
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
  return parseShopifyProduct(await fetchJson(jsonUrl), variant);
}

/** The currency the store's cart (and product JSON) uses for this visitor. */
async function shopifyCartCurrency(jsonUrl: string): Promise<string | null> {
  const c = (await fetchJson(new URL("/cart.js", jsonUrl).toString())) as { currency?: unknown } | null;
  return typeof c?.currency === "string" && /^[A-Z]{3}$/.test(c.currency) ? c.currency : null;
}

/** When the page was blocked, the store's /meta.json still gives its real name and currency. */
async function shopifyStore(jsonUrl: string): Promise<{ name: string | null; currency: string | null }> {
  const m = (await fetchJson(new URL("/meta.json", jsonUrl).toString())) as { name?: unknown; currency?: unknown } | null;
  return {
    name: typeof m?.name === "string" && m.name.trim() ? m.name.trim().slice(0, 60) : null,
    currency: typeof m?.currency === "string" && /^[A-Z]{3}$/.test(m.currency) ? m.currency : null,
  };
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
