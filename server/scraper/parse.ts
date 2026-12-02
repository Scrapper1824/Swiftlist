import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";

export type ProductMeta = {
  title: string | null;
  priceCents: number | null;
  /** The regular price when the store shows the item on sale (struck through). Always above priceCents. */
  listPriceCents: number | null;
  currency: string | null;
  imageUrl: string | null;
  storeName: string | null;
};

const SYMBOLS: [RegExp, string][] = [
  [/C\$|CA\$/, "CAD"], [/A\$|AU\$/, "AUD"], [/NZ\$/, "NZD"], [/US\$|\$/, "USD"],
  [/€/, "EUR"], [/£/, "GBP"], [/¥|￥/, "JPY"], [/₹/, "INR"], [/₩/, "KRW"], [/R\$/, "BRL"],
];

/** Parses "1,299.99", "1.299,99 €", "$12", 49.5 into integer cents. */
export function parsePrice(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) : null;
  if (typeof input !== "string") return null;
  const m = input.replace(/\s/g, "").match(/\d[\d.,]*/);
  if (!m) return null;
  let s = m[0].replace(/[.,]$/, "");
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? "." : ",";
    const thou = dec === "." ? "," : ".";
    s = s.split(thou).join("").replace(dec, ".");
  } else if (lastComma !== -1) {
    const tail = s.length - lastComma - 1;
    s = tail === 3 || s.split(",").length > 2 ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (s.split(".").length > 2) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function currencyFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const code = text.match(/\b(USD|EUR|GBP|CAD|AUD|NZD|JPY|INR|KRW|BRL|CHF|SEK|NOK|DKK|MXN|PLN)\b/i);
  if (code) return code[1].toUpperCase();
  for (const [re, cur] of SYMBOLS) if (re.test(text)) return cur;
  return null;
}

type Json = Record<string, unknown>;
const asArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isType = (node: Json, type: string) =>
  asArray(node["@type"] as string | string[]).some((t) => String(t).toLowerCase() === type.toLowerCase());

function findProducts(node: unknown, out: Json[] = []): Json[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    node.forEach((n) => findProducts(n, out));
    return out;
  }
  const obj = node as Json;
  if (isType(obj, "Product") || isType(obj, "ProductGroup")) out.push(obj);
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

function offerPrice(offers: unknown): { cents: number | null; listCents: number | null; currency: string | null } {
  for (const offer of asArray(offers as Json | Json[])) {
    if (!offer || typeof offer !== "object") continue;
    const o = offer as Json;
    // The selling price, never the struck-through one, even when a store lists that first.
    const spec = asArray(o.priceSpecification as Json | Json[])
      .find((x) => x && typeof x === "object" && !LIST_PRICE_TYPES.test(String(x.priceType ?? "")));
    const raw = o.price ?? o.lowPrice ?? spec?.price;
    const cents = parsePrice(raw);
    if (cents != null) {
      const cur = (o.priceCurrency ?? spec?.priceCurrency) as string | undefined;
      return { cents, listCents: listPriceFrom(o), currency: cur ? String(cur).toUpperCase() : null };
    }
    if (o.offers) {
      const nested = offerPrice(o.offers);
      if (nested.cents != null) return nested;
    }
  }
  return { cents: null, listCents: null, currency: null };
}

function fromJsonLd($: cheerio.CheerioAPI): Partial<ProductMeta> {
  const result: Partial<ProductMeta> = {};
  $('script[type="application/ld+json"]').each((_, el) => {
    if (result.title && result.priceCents != null) return;
    let data: unknown;
    try {
      data = JSON.parse($(el).text().trim().replace(/^\s*<!--|-->\s*$/g, ""));
    } catch {
      return;
    }
    for (const p of findProducts(data)) {
      result.title ??= typeof p.name === "string" ? p.name : undefined;
      result.imageUrl ??= imageFrom(p.image) ?? undefined;
      let { cents, listCents, currency } = offerPrice(p.offers);
      if (cents == null && p.hasVariant) {
        for (const v of asArray(p.hasVariant as Json[])) {
          ({ cents, listCents, currency } = offerPrice(v.offers));
          if (cents != null) break;
        }
      }
      if (cents != null && result.priceCents == null) {
        result.priceCents = cents;
        result.listPriceCents = listCents;
        result.currency = currency;
      }
      const brand = p.brand as Json | string | undefined;
      if (!result.storeName && brand && typeof brand === "object" && typeof brand.name === "string") {
        // Brand is a weak store-name hint; real site_name wins later.
        (result as Json)._brand = brand.name;
      }
    }
  });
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

/** Extracts product title, price, image and store from a page's HTML. */
export function parseProduct(html: string, pageUrl: string): ProductMeta {
  const $ = cheerio.load(html);
  const host = new URL(pageUrl).hostname.toLowerCase();
  const adapter = fromAdapters($, host);
  const ld = fromJsonLd($);

  const metaPrice = meta($, "product:price:amount", "og:price:amount", "twitter:data1", "price");
  const itempropPrice = $('[itemprop="price"]').first();
  const itempropRaw = itempropPrice.attr("content") ?? itempropPrice.text();

  // Facebook-style catalogs put the regular price in product:price and the deal in product:sale_price.
  const metaSale = parsePrice(meta($, "product:sale_price:amount", "og:sale_price:amount"));
  const metaRegular = parsePrice(metaPrice);
  const metaOnSale = metaSale != null && metaSale > 0 && metaRegular != null && metaRegular > metaSale;

  let priceCents =
    adapter.priceCents ?? ld.priceCents ?? (metaOnSale ? metaSale : metaRegular) ?? parsePrice(itempropRaw) ?? null;
  let currency =
    adapter.currency ?? ld.currency ??
    meta($, "product:price:currency", "og:price:currency", "priceCurrency") ??
    $('[itemprop="priceCurrency"]').first().attr("content") ??
    currencyFromText(metaPrice ?? itempropRaw) ?? null;
  if (priceCents === 0) priceCents = null;
  if (priceCents == null) currency = null;

  const listPriceCents = onlyIfHigher(
    adapter.listPriceCents ?? ld.listPriceCents ??
      parsePrice(meta($, "product:original_price:amount", "og:original_price:amount", "product:regular_price:amount")) ??
      (metaOnSale ? metaRegular : null) ??
      shopifyThemeListPrice($),
    priceCents,
  );

  const title =
    clean(adapter.title) ?? clean(ld.title) ??
    clean(meta($, "og:title", "twitter:title")) ?? clean($("h1").first().text()) ?? clean($("title").text());

  const imageUrl =
    absolutize(adapter.imageUrl, pageUrl) ?? absolutize(ld.imageUrl, pageUrl) ??
    absolutize(meta($, "og:image:secure_url", "og:image", "twitter:image", "twitter:image:src", "image"), pageUrl) ??
    absolutize($('link[rel="image_src"]').attr("href"), pageUrl) ??
    absolutize($('[itemprop="image"]').first().attr("content") ?? $('[itemprop="image"]').first().attr("src"), pageUrl);

  const storeName = clean(adapter.storeName) ?? clean(meta($, "og:site_name", "application-name"), 60) ?? prettyHost(host);

  return { title, priceCents, listPriceCents, currency: currency ? currency.toUpperCase().slice(0, 3) : null, imageUrl, storeName };
}
