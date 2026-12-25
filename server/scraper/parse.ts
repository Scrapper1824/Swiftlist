import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { currencyFromText, currencyOnSite, findMoney, parsePrice } from "./money.js";
import {
  embeddedPrice, microdataPrice, pickPrice, sameName, scanPage, trackingPrice, visiblePrice, wooVariationPrice, type PriceReading,
} from "./price.js";

export { currencyFromText, parsePrice };

export type ProductMeta = {
  title: string | null;
  priceCents: number | null;
  /** The regular price when the store shows the item on sale (struck through). Always above priceCents. */
  listPriceCents: number | null;
  currency: string | null;
  imageUrl: string | null;
  storeName: string | null;
};

type Json = Record<string, unknown>;
const asArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isType = (node: Json, type: string) =>
  asArray(node["@type"] as string | string[]).some((t) => String(t).toLowerCase().replace(/^.*[/:]/, "") === type.toLowerCase());

const PRODUCT_TYPES = ["Product", "ProductGroup", "IndividualProduct", "ProductModel", "Vehicle", "Car", "Book", "VideoGame", "SoftwareApplication"];

function findProducts(node: unknown, out: Json[] = []): Json[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    node.forEach((n) => findProducts(n, out));
    return out;
  }
  const obj = node as Json;
  if (PRODUCT_TYPES.some((t) => isType(obj, t))) out.push(obj);
  for (const key of ["@graph", "mainEntity", "itemListElement", "item"]) if (obj[key]) findProducts(obj[key], out);
  return out;
}

function imageFrom(v: unknown): string | null {
  for (const img of asArray(v as unknown)) {
    if (typeof img === "string" && img) return img;
    if (img && typeof img === "object") {
      const o = img as Json;
      const u = o.url ?? o.contentUrl;
      if (typeof u === "string" && u) return u;
    }
  }
  return null;
}

const LIST_PRICE_TYPES = /(ListPrice|StrikethroughPrice|MSRP|RegularPrice|SRP)$/i;

/** schema.org lets a sale show its regular price as a priceSpecification with priceType ListPrice. */
function listPriceFrom(o: Json): number | null {
  for (const spec of asArray(o.priceSpecification as Json | Json[])) {
    if (!spec || typeof spec !== "object") continue;
    if (LIST_PRICE_TYPES.test(String(spec.priceType ?? ""))) {
      const cents = parsePrice(spec.price);
      if (cents) return cents;
    }
  }
  return null;
}

type Offer = { cents: number | null; listCents: number | null; currency: string | null };
const NO_OFFER: Offer = { cents: null, listCents: null, currency: null };

/** The query of a link, to tell which size or colour an offer is for. */
const queryOf = (u: unknown, base: string): string => {
  try {
    return typeof u === "string" ? new URL(u, base).search : "";
  } catch {
    return "";
  }
};

function oneOffer(o: Json, pageUrl: string): Offer {
  // The selling price: never the struck-through one, a members' price or a price per 100 ml.
  const specs = asArray(o.priceSpecification as Json | Json[])
    .filter((x) => x && typeof x === "object" && !LIST_PRICE_TYPES.test(String(x.priceType ?? "")) && !x.validForMemberTier);
  const spec = specs.find((x) => !x.referenceQuantity) ?? specs[0];
  // Some stores leave a 0 in one field and the real price in the next.
  const cents = [o.price, o.lowPrice, spec?.price, spec?.minPrice].map(parsePrice).find((c) => c) ?? null;
  if (cents != null) {
    const cur = (o.priceCurrency ?? spec?.priceCurrency) as string | undefined;
    return { cents, listCents: listPriceFrom(o), currency: cur ? String(cur).toUpperCase() : null };
  }
  return o.offers ? offerPrice(o.offers, pageUrl) : NO_OFFER;
}

/** With several offers: the one the link points at, then the first in stock, then the first. */
function offerPrice(offers: unknown, pageUrl: string): Offer {
  const all = asArray(offers as Json | Json[])
    .filter((o) => o && typeof o === "object")
    .map((o) => ({ o, offer: oneOffer(o, pageUrl) }))
    .filter((x) => x.offer.cents != null);
  const query = new URL(pageUrl).search;
  const hit =
    (query && all.find((x) => queryOf(x.o.url, pageUrl) === query)) ||
    all.find((x) => /InStock$/i.test(String(x.o.availability ?? ""))) ||
    all[0];
  return hit ? hit.offer : NO_OFFER;
}

/** JSON.parse, forgiving the mistakes stores make: raw line breaks in text, trailing commas, comments. */
function looseJson(raw: string): unknown {
  const text = raw.trim().replace(/^\s*(<!--|\/\*\s*<!\[CDATA\[\s*\*\/|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)|(-->|\/\*\s*\]\]>\s*\*\/|\/\/\s*\]\]>|\]\]>)\s*$/g, "").trim();
  for (const t of [text, text.replace(/[\u0000-\u001f]+/g, " ").replace(/,\s*([}\]])/g, "$1").replace(/;\s*$/, "")]) {
    try {
      return JSON.parse(t);
    } catch {
      /* try the repaired text */
    }
  }
  return null;
}

/** Reads the page's own product from its JSON-LD, not the related products some stores list with it. */
function fromJsonLd($: cheerio.CheerioAPI, pageUrl: string): Partial<ProductMeta> {
  const products = $('script[type="application/ld+json"]').toArray().flatMap((el) => findProducts(looseJson($(el).text())));
  if (!products.length) return {};
  const names = [$("h1").first().text(), meta($, "og:title"), $("title").text()];
  const path = new URL(pageUrl).pathname.replace(/\/$/, "");
  const samePath = (u: unknown) => {
    try {
      return typeof u === "string" && path !== "" && new URL(u, pageUrl).pathname.replace(/\/$/, "") === path;
    } catch {
      return false;
    }
  };
  const isThis = (p: Json) =>
    samePath(p.url) || samePath(p["@id"]) || names.some((n) => sameName(typeof p.name === "string" ? p.name : null, n));
  const own = products.filter(isThis);
  // When nothing says which product the page is about, the first one is.
  const pool = own.length ? own : products;
  const result: Partial<ProductMeta> = {};
  for (const p of pool) {
    result.title ??= typeof p.name === "string" ? p.name : undefined;
    result.imageUrl ??= imageFrom(p.image) ?? undefined;
    if (result.priceCents != null) continue;
    let offer = offerPrice(p.offers, pageUrl);
    if (offer.cents == null && p.hasVariant) {
      offer = offerPrice(asArray(p.hasVariant as Json[]).flatMap((v) =>
        asArray(v?.offers as Json | Json[]).map((o) => (o && typeof o === "object" ? { url: v.url, ...o } : o))), pageUrl);
    }
    if (offer.cents != null) {
      result.priceCents = offer.cents;
      result.listPriceCents = offer.listCents;
      result.currency = offer.currency;
    }
  }
  return result;
}

function meta($: cheerio.CheerioAPI, ...names: string[]): string | null {
  for (const n of names) {
    const v =
      $(`meta[property="${n}"]`).attr("content") ??
      $(`meta[name="${n}"]`).attr("content") ??
      $(`meta[itemprop="${n}"]`).attr("content");
    if (v && v.trim()) return v.trim();
  }
  return null;
}

/** Hidden parts of an Amazon page: the used-offer row of the buy box, closed popovers and so on. */
const AMAZON_HIDDEN = ".aok-hidden, .a-hidden, [style*='display:none'], [style*='display: none']";
const visible = ($: cheerio.CheerioAPI) => (_: number, el: AnyNode) => $(el).closest(AMAZON_HIDDEN).length === 0;

/** Price text from an Amazon price box: the screen-reader copy, or the whole and fraction shown on screen. */
function amazonBoxPrice($: cheerio.CheerioAPI, box: cheerio.Cheerio<AnyNode>): string {
  const label = box.find("#apex-pricetopay-accessibility-label").first().text();
  if (/\d/.test(label)) return label.replace(/with\s+\d+\s*percent.*$/i, "");
  let pay = box.find(".priceToPay, .apex-pricetopay-value").first();
  if (!pay.length) pay = box.find(".a-price:not(.a-text-price)").filter(visible($)).first();
  const off = pay.find(".a-offscreen").first().text();
  if (/\d/.test(off)) return off;
  const whole = pay.find(".a-price-whole").first().text().replace(/[^\d,]/g, "");
  if (!whole) return "";
  const frac = pay.find(".a-price-fraction").first().text().replace(/\D/g, "") || "00";
  return `${pay.find(".a-price-symbol").first().text()}${whole}.${frac}`;
}

/**
 * Reads the price in Amazon's buy box for the variant in the link: the main price box when it has an
 * offer (never the hidden used-offer row or other products further down the page), then a used-only
 * offer, then older layouts. Amazon pages are full of other prices (sponsored items, "compare with
 * similar", bundles, "New & Used from"), so nothing is ever read from the page at large.
 */
function amazonPrice($: cheerio.CheerioAPI): { price: string; list: string; currency: string | null } {
  const boxes = $("#corePriceDisplay_desktop_feature_div, #corePriceDisplay_mobile_feature_div, #corePrice_feature_div, #corePrice_mobile_feature_div, #corePrice_desktop")
    .filter(visible($));
  // The price box with the list price is the one Amazon shows; the plain corePrice copy is a fallback.
  const ordered = [
    ...boxes.toArray().filter((el) => /corePriceDisplay/.test($(el).attr("id") ?? "")),
    ...boxes.toArray().filter((el) => !/corePriceDisplay/.test($(el).attr("id") ?? "")),
  ];
  let price = "";
  for (const el of ordered) {
    price = amazonBoxPrice($, $(el));
    if (price) break;
  }
  let list = "";
  for (const el of ordered) {
    list = amazonListPrice($, $(el));
    if (list) break;
  }
  if (!price) {
    // A page with only a used (or renewed) offer shows it in its own buy box.
    price =
      $("#usedBuySection .offer-price").filter(visible($)).first().text() ||
      $('#buybox input[name="items[0.base][customerVisiblePrice][displayString]"]').first().attr("value") ||
      $("#priceblock_dealprice, #priceblock_ourprice, #price_inside_buybox, #newBuyBoxPrice").first().text() ||
      "";
  }
  if (!list && price) {
    // The "quick view" summary repeats the list price of the offer shown.
    const pqv = $("#pqv-price-list-price");
    if (/list\s*price/i.test(pqv.text())) list = pqv.find(".a-text-strike").first().text();
  }
  const currency =
    $('#buybox input[name="items[0.base][customerVisiblePrice][currencyCode]"]').first().attr("value") ?? null;
  return { price, list, currency };
}

/**
 * Amazon's "List Price" / "Typical price", struck through next to a deal, from one price box.
 * It must be visible and labelled: the page is full of other products' crossed-out prices,
 * which once made a $29.99 tamper look like it was cut from $325.
 */
function amazonListPrice($: cheerio.CheerioAPI, box: cheerio.Cheerio<AnyNode>): string {
  const label = box.find(".apex-basisprice-offscreen-label").filter(visible($)).first().text();
  if (/list\s*price|typical/i.test(label) && /\d/.test(label)) return label;
  const struck = box
    .find('.basisPrice .a-price[data-a-strike="true"] .a-offscreen, .a-price.a-text-price[data-a-strike="true"] .a-offscreen')
    .filter(visible($))
    .first();
  if (!struck.length) return "";
  const around = struck.closest(".basisPrice, .a-section, td, tr, span.a-size-small, div").first().text();
  return /list\s*price|typical|\bwas\b|regular|precio|prix|preis|\bRRP\b|\bM\.?R\.?P/i.test(around) ? struck.text() : "";
}

/** Store-specific selectors for big retailers whose metadata is thin or script-rendered. */
function fromAdapters($: cheerio.CheerioAPI, host: string): Partial<ProductMeta> {
  if (/(^|\.)amazon\./.test(host)) {
    const { price: priceText, list: listText, currency } = amazonPrice($);
    const img = $("#landingImage").attr("data-old-hires") || $("#landingImage").attr("src") || $("#imgBlkFront").attr("src");
    return {
      title: $("#productTitle").text().trim() || null,
      priceCents: parsePrice(priceText),
      listPriceCents: parsePrice(listText),
      currency: currency ?? currencyFromText(priceText),
      imageUrl: img || null,
      storeName: "Amazon",
    };
  }
  if (/(^|\.)etsy\.com$/.test(host)) {
    const priceText = $('[data-buy-box-region="price"] p').first().text();
    return { priceCents: parsePrice(priceText), currency: currencyFromText(priceText), storeName: "Etsy" };
  }
  return {};
}

export function prettyHost(host: string): string {
  const base = host.replace(/^www\.|^m\./, "").split(".").slice(-2)[0] ?? host;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function absolutize(u: string | null | undefined, base: string): string | null {
  if (!u) return null;
  try {
    const abs = new URL(u.trim(), base);
    return abs.protocol === "http:" || abs.protocol === "https:" ? abs.toString() : null;
  } catch {
    return null;
  }
}

const clean = (s: string | null | undefined, max = 300) =>
  s ? s.replace(/\s+/g, " ").trim().slice(0, max) || null : null;

/** A "was" price only means something when it is above what the item costs now. */
export function onlyIfHigher(list: number | null | undefined, price: number | null | undefined): number | null {
  if (list == null || price == null || !(list > price)) return null;
  return list;
}

/** Shopify's stock themes mark a sale with .price--on-sale and show the regular price in a <s>. */
function shopifyThemeListPrice($: cheerio.CheerioAPI): number | null {
  const box = $(".price--on-sale").first();
  if (!box.length) return null;
  return parsePrice(box.find("s .price-item--regular, s.price-item--regular, .price__sale s").first().text());
}

/**
 * "Price: $8.34" from the two label/data pairs in Twitter cards. The label matters: many sites use
 * the same tags for "Est. reading time: 1 minute", which once showed up as a price of $1.
 */
function twitterPrice($: cheerio.CheerioAPI): string | null {
  for (const n of [1, 2]) {
    const data = meta($, `twitter:data${n}`);
    if (!data) continue;
    const label = meta($, `twitter:label${n}`);
    if (label ? /price|preis|prix|precio|prezzo|prijs/i.test(label) && /\d/.test(data) : findMoney(data).length) return data;
  }
  return null;
}

/** Extracts product title, price, image and store from a page's HTML. */
export function parseProduct(html: string, pageUrl: string): ProductMeta {
  const $ = cheerio.load(html);
  const host = new URL(pageUrl).hostname.toLowerCase();
  const adapter = fromAdapters($, host);
  const ld = fromJsonLd($, pageUrl);
  const title =
    clean(adapter.title) ?? clean(ld.title) ??
    clean(meta($, "og:title", "twitter:title")) ?? clean($("h1").first().text()) ?? clean($("title").text());

  const metaPrice =
    meta($, "product:price:amount", "og:price:amount") ?? twitterPrice($) ?? ($('meta[name="price"]').attr("content") || null);
  // Facebook-style catalogs put the regular price in product:price and the deal in product:sale_price.
  const metaSale = parsePrice(meta($, "product:sale_price:amount", "og:sale_price:amount"));
  const metaRegular = parsePrice(metaPrice);
  const metaOnSale = metaSale != null && metaSale > 0 && metaRegular != null && metaRegular > metaSale;
  const metaCents = metaOnSale ? metaSale : metaRegular;

  // Amazon pages are full of other products' prices, so only its buy box and tags are read there.
  const wholePage = !/(^|\.)amazon\./.test(host);
  const scan = scanPage($);
  const readings: (PriceReading | null)[] = [
    ld.priceCents ? { cents: ld.priceCents, listCents: ld.listPriceCents ?? null, currency: ld.currency ?? null, weight: 10 } : null,
    metaCents
      ? {
          cents: metaCents, listCents: metaOnSale ? metaRegular : null, weight: 6,
          currency: meta($, "product:price:currency", "og:price:currency") ?? currencyOnSite(metaPrice, host),
        }
      : null,
    microdataPrice($, scan, host),
    ...(wholePage
      ? [wooVariationPrice($, pageUrl), visiblePrice($, scan, host), trackingPrice($), embeddedPrice($, [title, $("h1").first().text()], pageUrl)]
      : []),
  ];
  const found = adapter.priceCents
    ? { cents: adapter.priceCents, listCents: adapter.listPriceCents ?? null, currency: adapter.currency ?? null }
    : pickPrice(readings);

  const priceCents = found?.cents ?? null;
  const currency = found
    ? found.currency ?? ld.currency ??
      meta($, "product:price:currency", "og:price:currency", "priceCurrency") ??
      $('[itemprop="priceCurrency"]').first().attr("content") ??
      readings.find((r) => r?.currency)?.currency ?? null
    : null;

  const listPriceCents = onlyIfHigher(
    found?.listCents ??
      parsePrice(meta($, "product:original_price:amount", "og:original_price:amount", "product:regular_price:amount")) ??
      shopifyThemeListPrice($),
    priceCents,
  );

  const imageUrl =
    absolutize(adapter.imageUrl, pageUrl) ?? absolutize(ld.imageUrl, pageUrl) ??
    absolutize(meta($, "og:image:secure_url", "og:image", "twitter:image", "twitter:image:src", "image"), pageUrl) ??
    absolutize($('link[rel="image_src"]').attr("href"), pageUrl) ??
    absolutize($('[itemprop="image"]').first().attr("content") ?? $('[itemprop="image"]').first().attr("src"), pageUrl);

  const storeName = clean(adapter.storeName) ?? clean(meta($, "og:site_name", "application-name"), 60) ?? prettyHost(host);

  return { title, priceCents, listPriceCents, currency: currency ? currency.toUpperCase().slice(0, 3) : null, imageUrl, storeName };
}
