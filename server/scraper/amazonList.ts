import * as cheerio from "cheerio";
import { currencyFromText, parsePrice } from "./parse.js";
import { safeFetch } from "./safeFetch.js";

/** One item found on an Amazon wish list, ready to show in the import preview. */
export type AmazonListItem = {
  key: string;
  title: string;
  url: string | null;
  priceCents: number | null;
  currency: string | null;
  imageUrl: string | null;
  note: string;
  quantity: number;
};

export type AmazonListPage = { listName: string | null; items: AmazonListItem[]; nextUrl: string | null };

export type AmazonListResult = {
  listName: string | null;
  items: AmazonListItem[];
  /** Set when Amazon stopped answering part-way, so only the first pages came back. */
  partial: boolean;
};

/** Thrown when Amazon answers with a robot check, a sign-in page or another non-list page. */
export class AmazonImportError extends Error {
  constructor(message: string, public code: "blocked" | "private" | "not-a-list" | "empty") {
    super(message);
  }
}

const AMAZON_HOST = /(^|\.)amazon\.(com|ca|com\.mx|com\.br|co\.uk|de|fr|it|es|nl|se|pl|com\.be|com\.tr|ae|sa|eg|in|co\.jp|sg|com\.au)$/i;
const SHORT_HOST = /^(a\.co|amzn\.to|amzn\.eu|amzn\.asia)$/i;
const LIST_PATH = /\/(hz\/wishlist\/(ls|genericItemsPage|printview)|gp\/registry\/wishlist|registry\/wishlist|wishlist)\/([A-Z0-9]{6,20})/i;

export function isAmazonHost(host: string) {
  return AMAZON_HOST.test(host.replace(/^www\.|^smile\./i, ""));
}

/** Accepts the usual ways people copy a wish list link, including a.co short links. */
export function checkAmazonListUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    throw new AmazonImportError("That doesn't look like a link.", "not-a-list");
  }
  if (SHORT_HOST.test(u.hostname)) return u;
  if (!isAmazonHost(u.hostname)) throw new AmazonImportError("Paste a link to an Amazon wish list.", "not-a-list");
  if (!LIST_PATH.test(u.pathname)) {
    throw new AmazonImportError(
      "That's an Amazon link, but not a wish list. Open the list on Amazon, choose Share, and copy the list link.",
      "not-a-list",
    );
  }
  return u;
}

/** Turns any list link into the canonical first page, which keeps the sort and filter predictable. */
export function canonicalListUrl(u: URL): string {
  const m = u.pathname.match(LIST_PATH);
  if (!m) return u.toString();
  return `https://${u.hostname}/hz/wishlist/ls/${m[3].toUpperCase()}?filter=unpurchased&sort=default&viewType=list`;
}

const clean = (s: string | undefined | null, max = 300) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Amazon serves thumbnails like `abc._SS135_.jpg`. Dropping the size token gives the full image.
 * Pages saved from a browser often inline pictures as data URIs; real ones are kept (the server
 * stores them as files), and tiny lazy-load placeholders are dropped.
 */
export function fullSizeImage(src: string | undefined | null): string | null {
  if (!src) return null;
  if (src.startsWith("data:")) return /^data:image\/(jpeg|png|webp|gif|avif);base64,/.test(src) && src.length > 400 ? src : null;
  return src.replace(/\._[A-Z0-9_,]+_\.(jpe?g|png|webp|gif)(\?.*)?$/i, ".$1");
}

function asinOf(el: cheerio.Cheerio<never>, href: string | undefined): string | null {
  const params = el.attr("data-reposition-action-params");
  if (params) {
    try {
      const ext = String(JSON.parse(params).itemExternalId ?? "");
      const m = ext.match(/ASIN:([A-Z0-9]{10})/i);
      if (m) return m[1].toUpperCase();
    } catch { /* fall through */ }
  }
  const m = href?.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
  return m ? m[1].toUpperCase() : null;
}

function detectProblem($: cheerio.CheerioAPI, pageUrl: string) {
  const title = clean($("title").text()).toLowerCase();
  if ($('form[action*="validateCaptcha"]').length || title.includes("robot check")) {
    throw new AmazonImportError(
      "Amazon asked for a robot check, so the fox couldn't read the list. Wait a minute and try again, or upload the saved page instead.",
      "blocked",
    );
  }
  if (/\/ap\/signin/.test(pageUrl) || $('form[name="signIn"]').length) {
    throw new AmazonImportError(
      "Amazon wants a sign-in to see this list, which usually means it's private. On Amazon, open the list, choose ... > Manage list, set Privacy to Public or Shared, then try again.",
      "private",
    );
  }
}

/** Reads one page of an Amazon wish list (the first page, or one of the "show more" pages). */
export function parseAmazonListPage(html: string, pageUrl: string): AmazonListPage {
  const $ = cheerio.load(html);
  detectProblem($, pageUrl);
  const base = new URL(pageUrl);
  const origin = `${base.protocol}//${base.host}`;
  const items: AmazonListItem[] = [];

  // Desktop layout: li[data-itemid] with itemName_/itemPrice_/itemImage_ ids.
  // Mobile layout (what phones get, and what a page saved on a phone contains): li#itemWrapper_*
  // with item_title_/image_ ids and the ASIN in data-csa-c-item-id.
  $("li[data-itemid], li[data-id].g-item-sortable, li[id^='itemWrapper_'], li.awl-item-wrapper").each((_i, node) => {
    const li = $(node) as unknown as cheerio.Cheerio<never>;
    const itemId = li.attr("data-itemid") || li.attr("data-id") || (li.attr("id") ?? "").replace(/^itemWrapper_/, "");
    const nameEl = li.find('a[id^="itemName_"]').first();
    const mobileTitle = li.find('[id^="item_title_"]').first();
    const title = clean(
      nameEl.attr("title") || nameEl.text() || li.find('[id^="itemName_"]').first().text() ||
      mobileTitle.text() || li.find("img[alt]").first().attr("alt"),
    );
    if (!title) return;
    const href = nameEl.attr("href") || mobileTitle.closest("a").attr("href") || li.find('a[href*="/dp/"]').first().attr("href");
    const csaAsin = li.find('[data-csa-c-item-type="asin"][data-csa-c-item-id]').first().attr("data-csa-c-item-id");
    const asin = asinOf(li, href) ?? (csaAsin && /^[A-Z0-9]{10}$/i.test(csaAsin) ? csaAsin.toUpperCase() : null);
    let url: string | null = null;
    if (asin) url = `${origin}/dp/${asin}`;
    else if (href) {
      try {
        const abs = new URL(href, origin);
        if (abs.protocol === "https:" || abs.protocol === "http:") url = abs.toString();
      } catch { /* no link */ }
    }

    const priceText =
      clean(li.find('[id^="itemPrice_"] .a-offscreen').first().text()) ||
      clean(li.find('[id^="itemPrice_"]').first().text()) ||
      clean(li.find('.a-price:not([data-a-strike="true"]) > .a-offscreen').first().text());
    const attrPrice = Number(li.attr("data-price"));
    let priceCents = parsePrice(priceText) ?? (Number.isFinite(attrPrice) && attrPrice > 0 ? Math.round(attrPrice * 100) : null);
    if (priceCents === 0) priceCents = null;
    const currency = priceCents == null ? null : currencyFromText(priceText) ?? currencyFromDomain(base.hostname);

    const img = li.find('[id^="itemImage_"] img, [id^="image_"] img').first();
    const imageUrl = fullSizeImage(img.attr("data-a-hires") || img.attr("src") || img.attr("data-src"));

    const note = clean(li.find('[id^="itemComment_"]').first().text(), 2000);
    const requested = parseInt(clean(li.find('[id^="itemRequested_"]').first().text()), 10);

    items.push({
      key: asin ?? (itemId || url || title),
      title, url, priceCents, currency, imageUrl, note,
      quantity: Number.isFinite(requested) && requested > 0 ? Math.min(requested, 99) : 1,
    });
  });

  const listName = clean(
    $("#profile-list-name").first().text() || $('[id^="listTitle_"]').first().text() ||
    $("#list-header h1, #wl-list-info h1").first().text(),
  ) || null;

  let nextUrl: string | null = null;
  const more = $('input[name="showMoreUrl"]').attr("value");
  if (more && !$("#endOfListMarker").length) {
    try {
      nextUrl = new URL(more, origin).toString();
    } catch { /* no more pages */ }
  }
  return { listName, items, nextUrl };
}

function currencyFromDomain(host: string): string | null {
  const tld = host.replace(/^.*amazon\./i, "").toLowerCase();
  const map: Record<string, string> = {
    com: "USD", ca: "CAD", "com.mx": "MXN", "com.br": "BRL", "co.uk": "GBP", de: "EUR", fr: "EUR", it: "EUR",
    es: "EUR", nl: "EUR", "com.be": "EUR", se: "SEK", pl: "PLN", in: "INR", "co.jp": "JPY", "com.au": "AUD", sg: "SGD",
  };
  return map[tld] ?? null;
}

function dedupe(items: AmazonListItem[]) {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)));
}

/** Parses a list page that the person saved from their own browser (used when Amazon blocks the server). */
export function parseSavedAmazonList(html: string): AmazonListResult {
  const $ = cheerio.load(html);
  const canonical = $('link[rel="canonical"]').attr("href") || $('meta[property="og:url"]').attr("content");
  let base = "https://www.amazon.com/";
  try {
    if (canonical && isAmazonHost(new URL(canonical).hostname)) base = canonical;
  } catch { /* keep default */ }
  const page = parseAmazonListPage(html, base);
  if (!page.items.length) {
    throw new AmazonImportError(
      "The fox couldn't find any wish list items in that file. Open the list on Amazon, scroll to the very bottom, then save it with Ctrl+S as \"Webpage, Complete\".",
      "empty",
    );
  }
  return { listName: page.listName, items: dedupe(page.items), partial: false };
}

const MAX_PAGES = 25;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fetches a public wish list, following Amazon's "show more" pages until the end of the list. */
export async function fetchAmazonList(raw: string, fetcher = safeFetch): Promise<AmazonListResult> {
  let start = checkAmazonListUrl(raw);
  if (SHORT_HOST.test(start.hostname)) {
    const res = await fetcher(start.toString(), { maxBytes: 64_000 });
    start = checkAmazonListUrl(res.url);
  }

  const first = await fetcher(canonicalListUrl(start), { maxBytes: 8_000_000, timeoutMs: 15_000 });
  if (first.status === 404) throw new AmazonImportError("Amazon says that list doesn't exist. Check the link and try again.", "not-a-list");
  if (first.status === 503 || first.status === 429) {
    throw new AmazonImportError(
      "Amazon is turning the fox away right now. Wait a minute and try again, or upload the saved page instead.",
      "blocked",
    );
  }
  if (first.status >= 400) throw new AmazonImportError(`Amazon answered with an error (${first.status}).`, "blocked");
  const page = parseAmazonListPage(first.body.toString("utf8"), first.url);
  if (!page.items.length) {
    throw new AmazonImportError(
      "That list looks empty, or it's private. On Amazon, make sure the list's privacy is Public or Shared.",
      "empty",
    );
  }

  const items = [...page.items];
  let next = page.nextUrl;
  let partial = false;
  for (let n = 1; next && n < MAX_PAGES; n++) {
    await sleep(350);
    try {
      const res = await fetcher(next, { maxBytes: 8_000_000, timeoutMs: 15_000 });
      if (res.status >= 400) throw new Error(String(res.status));
      const more = parseAmazonListPage(res.body.toString("utf8"), res.url);
      if (!more.items.length) {
        next = null;
        break;
      }
      items.push(...more.items);
      next = more.nextUrl === next ? null : more.nextUrl;
    } catch {
      partial = true;
      break;
    }
  }
  if (next) partial = true;
  return { listName: page.listName, items: dedupe(items), partial };
}
