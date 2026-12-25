import type * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { currencyOnSite, findMoney, parsePrice } from "./money.js";

/**
 * Works out a product's price on any store. Stores publish it in several places, and any one of
 * them can be missing, stale or about something else. So every place is read on its own, each
 * reading is a vote, and the price with the most weight behind it wins. A number only counts when
 * something says that it is a price: "no price" is better than a wrong one.
 */
export type PriceReading = { cents: number; listCents: number | null; currency: string | null; weight: number };

type $ = cheerio.CheerioAPI;
type Json = Record<string, unknown>;

/** The strongest price; on a tie, the reading that comes first. */
export function pickPrice(readings: (PriceReading | null | undefined)[]): Omit<PriceReading, "weight"> | null {
  const groups = new Map<number, { weight: number; all: PriceReading[] }>();
  for (const r of readings) {
    if (!r || !(r.cents > 0)) continue;
    const g = groups.get(r.cents) ?? { weight: 0, all: [] };
    g.weight += r.weight;
    g.all.push(r);
    groups.set(r.cents, g);
  }
  let best: { weight: number; all: PriceReading[] } | null = null;
  for (const g of groups.values()) if (!best || g.weight > best.weight) best = g;
  if (!best) return null;
  return {
    cents: best.all[0].cents,
    listCents: best.all.find((r) => r.listCents && r.listCents > r.cents)?.listCents ?? null,
    currency: best.all.find((r) => r.currency)?.currency ?? null,
  };
}

/** Lowercase words only, to compare a product's name between two places. */
const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[®™©]|[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = words(a ?? ""), y = words(b ?? "");
  if (!x || !y) return false;
  if (x === y) return true;
  // "Dryer Sheets" and "Dryer Sheets | Store name"
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 8 && long.startsWith(`${short} `);
}

// Parts of a page that show other products' prices, or amounts that aren't a product's price.
const ELSEWHERE = /(^|[\s_-])(related|up-?sells?|cross-?sells?|recommend\w*|recommendations?|similar|also-?(like|bought|viewed)|recently|suggest\w*|products|product-?(card|tile|grid|list|carousel|slider)s?|mini-?cart|cart-?(drawer|summary|totals?|subtotal|items?|contents|sidebar)|bundles?|frequently|compare|accessories|reviews?|shipping|financing|installments?|afterpay|klarna|affirm|gift-?cards?|mega-?menu|announcement|promo-?bar)(?=$|[\s_-])/i;
const HIDDEN = "[hidden], .hidden, .d-none, [style*='display:none'], [style*='display: none'], template, noscript";

const mainHeading = ($: $) => {
  const all = $("h1").toArray();
  return all.find((h) => /product/i.test(`${$(h).attr("class") ?? ""} ${$(h).attr("itemprop") ?? ""}`)) ?? all.find((h) => $(h).text().trim()) ?? null;
};

const PRICE_ATTRS = ["class", "id", "data-testid", "data-test"];
const NOT_A_BOX = /^(body|html|main|script|style|input|form|meta|select|option|link|template|noscript)$/;
const MAX_FOUND = 300;

/** The text of an element, or null when it is too big to be a price. */
function smallText(el: AnyNode, maxChars = 1200, maxNodes = 300): string | null {
  let out = "";
  let nodes = 0;
  const todo: AnyNode[] = [el];
  while (todo.length) {
    const n = todo.pop()!;
    if (++nodes > maxNodes) return null;
    if (n.type === "text") out += n.data;
    else if ("children" in n) {
      if (n.children.length > maxNodes) return null;
      for (let i = n.children.length - 1; i >= 0; i--) todo.push(n.children[i]);
    }
    if (out.length > maxChars) return null;
  }
  return out;
}

type Found = { el: Element; at: number; text: string };
export type PageScan = { headingAt: number; boxes: Found[]; tagged: Found[] };

/**
 * One pass over the page, collecting the price boxes and price tags that belong to this product.
 * A single walk with fixed limits, because anyone can sign up and paste a link to a page built to be slow.
 */
export function scanPage($: $): PageScan {
  const heading = mainHeading($);
  // Whatever contains the product's name is never "another product", whatever its class says.
  const around = new Set<AnyNode>();
  for (let n: AnyNode | null = heading; n; n = n.parent) around.add(n);

  const scan: PageScan = { headingAt: 0, boxes: [], tagged: [] };
  type Step = { n: AnyNode; off: boolean; inBox: boolean };
  const todo: Step[] = $.root().toArray().map((n) => ({ n, off: false, inBox: false }));
  for (let at = 0; todo.length; at++) {
    const { n, off: parentOff, inBox: parentBox } = todo.pop()!;
    let off = parentOff;
    let inBox = parentBox;
    if (n === heading) scan.headingAt = at;
    if (n.type === "tag") {
      const e = n as Element;
      const a = e.attribs;
      if (around.has(n)) off = false;
      else if (/^(header|footer|nav|aside)$/.test(e.name)) off = true;
      else if (!/^(body|html|main)$/.test(e.name) && ELSEWHERE.test(`${(a.class ?? "").slice(0, 400)} ${(a.id ?? "").slice(0, 100)}`)) off = true;
      const hidden = a.hidden !== undefined || /display:\s*none/i.test((a.style ?? "").slice(0, 400)) ||
        /^(template|noscript)$/.test(e.name) || /(^|\s)(hidden|d-none)(\s|$)/.test((a.class ?? "").slice(0, 400));
      const prop = a.itemprop ?? a.property;
      if (!off && /^(price|lowPrice|schema:price)$/.test(prop ?? "") && scan.tagged.length < MAX_FOUND) {
        scan.tagged.push({ el: e, at, text: a.content || a.value || smallText(e) || "" });
      }
      if (/^(isRelatedTo|isSimilarTo|priceSpecification)$/.test(prop ?? "")) off = true;
      // Struck-through or hidden: no price box in here. Price tags in hidden parts still count.
      if (hidden || /^(del|s|strike)$/.test(e.name)) inBox = true;
      if (!off && !inBox && !around.has(n) && !NOT_A_BOX.test(e.name) && scan.boxes.length < MAX_FOUND &&
        (a["data-price-amount"] !== undefined || PRICE_ATTRS.some((k) => a[k] && /price/i.test(a[k].slice(0, 400))))) {
        const text = smallText(e);
        // The outermost box, so the crossed-out and the current price stay together.
        if (text && /\d/.test(text)) {
          scan.boxes.push({ el: e, at, text });
          inBox = true;
        }
      }
    }
    if ("children" in n && n.type !== "script" && n.type !== "style") {
      for (let i = n.children.length - 1; i >= 0; i--) todo.push({ n: n.children[i], off, inBox });
    }
  }
  return scan;
}

const STRUCK = "del, s, strike";
const WAS_CLASS = /(^|[\s_-])(old|was|compare(-?at)?|list|msrp|rrp|srp|original|strike(d|-?through|out)?|crossed|before|previous|non-?sale|rrp)(?=$|[\s_-])/i;
const REGULAR_CLASS = /(^|[\s_-])regular(?=$|[\s_-])/i;

/** The text of a price box, with "$8<sup>34</sup>" read as $8.34 rather than $834. */
function boxText($: $, el: AnyNode, skip: Set<AnyNode>): string {
  let out = "";
  const walk = (n: AnyNode) => {
    if (skip.has(n)) return void (out += " | ");
    if (n.type === "text") return void (out += n.data);
    if (n.type !== "tag") return;
    const e = n as Element;
    const inner = $(e).text().trim();
    const cents = /^\d{2}$/.test(inner) && (e.name === "sup" || /cent|fraction|decimal/i.test(e.attribs.class ?? ""));
    if (cents && /\d\s*$/.test(out)) return void (out = `${out.trimEnd()}.${inner} `);
    const block = /^(p|div|li|dd|dt|tr|td|br|del|ins|s)$/.test(e.name);
    if (block) out += " ";
    e.children.forEach(walk);
    if (block) out += " ";
  };
  walk(el);
  return out.replace(/\s+/g, " ");
}

/** The amounts in a text that could be what the item costs: no savings, shipping, per-month or per-unit ones. */
function sellingAmounts(text: string) {
  return findMoney(text).filter((m) => {
    const before = text.slice(Math.max(0, m.index - 28), m.index);
    const after = text.slice(m.end, m.end + 24);
    if (/(\bsave|savings?|you save|\boff|shipping|delivery|orders?|over|payments? of|installments? of|discount|deposit|tax|\bwas|msrp|rrp|list price|original price( was)?|regular price( was)?|regularly|compare at|up to)[\s:]*(up to)?[\s:(-]*$/i.test(before)) return false;
    if (/^\s*(off\b|\/\s*\w|per\b|a month|monthly|mo\b|x\s*\d|shipping|discount|gift)/i.test(after)) return false;
    return true;
  });
}

/** The price a shopper sees: the first price box after the product's name that isn't about something else. */
export function visiblePrice($: $, scan: PageScan, host: string): PriceReading | null {
  let best: { score: number; reading: PriceReading } | null = null;
  for (const { el, at, text: whole } of scan.boxes) {
    const parts = $(el).find("*").addBack().toArray();
    const cls = (n: AnyNode) => ($(n).attr("class") ?? "").slice(0, 400);
    const skip = new Set<AnyNode>(parts.filter((n) =>
      $(n).is(STRUCK) || $(n).is(HIDDEN) || $(n).is("script, style") || (n !== el && WAS_CLASS.test(cls(n)))));
    if (skip.has(el) || WAS_CLASS.test(cls(el))) continue;
    let text = boxText($, el, skip);
    let selling = sellingAmounts(text);
    const regular = parts.filter((n) => n !== el && REGULAR_CLASS.test(cls(n)) && !skip.has(n));
    if (regular.length && selling.length > 1) {
      // "Regular" is the was-price only when another price stands next to it.
      const without = boxText($, el, new Set([...skip, ...regular]));
      const rest = sellingAmounts(without);
      if (rest.length) [text, selling] = [without, rest];
    }
    if (!selling.length) continue;
    const labelled = selling.find((m) => /(current price( is)?|sale price|now|our price|today)[\s:]*$/i.test(text.slice(Math.max(0, m.index - 24), m.index)));
    const pay = labelled ?? selling[0];
    const list = findMoney(whole.replace(/\s+/g, " ")).map((m) => m.cents);
    const struck = [...skip, ...(regular.length ? regular : [])]
      .filter((n) => !$(n).is(HIDDEN) && !$(n).is("script, style"))
      .flatMap((n) => findMoney(boxText($, n, new Set())))
      .map((m) => m.cents).filter((c) => c > pay.cents && list.includes(c));

    const distance = at - scan.headingAt;
    const score = (distance >= 0 ? 100 : 40) - Math.min(Math.abs(distance) / 20, 35);
    if (!best || score > best.score) {
      best = { score, reading: { cents: pay.cents, listCents: struck[0] ?? null, currency: currencyOnSite(pay.text, host), weight: 5 } };
    }
  }
  return best?.reading ?? null;
}

/** <span itemprop="price"> of this product, not of the related products further down. */
export function microdataPrice($: $, scan: PageScan, host: string): PriceReading | null {
  for (const { el, text: raw } of scan.tagged) {
    const cents = parsePrice(raw);
    if (!cents) continue;
    const offer = $(el).closest('[itemprop="offers"], [property="offers"], [itemtype*="Offer"], [typeof*="Offer"]');
    const cur = offer.find('[itemprop="priceCurrency"], [property="priceCurrency"]').first();
    return { cents, listCents: null, currency: cur.attr("content") || cur.text().trim() || currencyOnSite(raw, host), weight: 6 };
  }
  return null;
}

/** WooCommerce keeps the price of every size and colour in the add-to-cart form. */
export function wooVariationPrice($: $, pageUrl: string): PriceReading | null {
  const raw = $("form.variations_form[data-product_variations]").first().attr("data-product_variations");
  if (!raw || raw === "false") return null;
  let list: Json[];
  try {
    list = JSON.parse(raw) as Json[];
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const wanted = [...new URL(pageUrl).searchParams].filter(([k]) => k.startsWith("attribute_"));
  const id = new URL(pageUrl).searchParams.get("variation_id");
  if (!wanted.length && !id) return null;
  const hit = list.find((v) => v && typeof v === "object" && (id
    ? String(v.variation_id) === id
    : wanted.every(([k, val]) => {
        const own = (v.attributes as Json | undefined)?.[k];
        return own === "" || String(own ?? "").toLowerCase() === val.toLowerCase();
      })));
  const cents = parsePrice(hit?.display_price);
  // The link names this exact option, so it outweighs the page's "from" price everywhere else.
  return cents ? { cents, listCents: parsePrice(hit!.display_regular_price), currency: null, weight: 30 } : null;
}

/** What the store reports to Google or Facebook when someone looks at the product. */
export function trackingPrice($: $): PriceReading | null {
  for (const el of $("script:not([src])").toArray()) {
    const js = $(el).text();
    const at = js.search(/["'](view_item|ViewContent)["']/);
    if (at < 0) continue;
    const part = js.slice(at, at + 2500);
    const m = part.match(/["']?\b(?:value|price)["']?\s*:\s*["']?(\d+(?:\.\d+)?)["']?\s*[,}\n]/);
    const cents = m && parsePrice(m[1]);
    if (!cents) continue;
    const cur = part.match(/["']?currency["']?\s*:\s*["']([A-Z]{3})["']/);
    return { cents, listCents: null, currency: cur?.[1] ?? null, weight: 4 };
  }
  return null;
}

const SELL_KEYS = ["salePrice", "sale_price", "currentPrice", "current_price", "finalPrice", "final_price", "offerPrice", "sellingPrice", "real_price", "price"];
const VALUE_KEYS = ["real_price", "min_sku_price", "value", "amount", "current", "sale", "final", "price", "formatted", "formattedPrice"];

/** An amount that is certainly in whole currency units: "8.34", 8.34 or "$8". A bare 834 could be cents. */
function sureAmount(v: unknown, host: string, depth = 0): { cents: number; currency: string | null } | null {
  if (typeof v === "number") return Number.isInteger(v) ? null : { cents: Math.round(v * 100), currency: null };
  if (typeof v === "string") {
    if (/^\s*\d+\.\d{2}\s*$/.test(v)) return { cents: parsePrice(v)!, currency: null };
    const m = v.length < 40 ? findMoney(v)[0] : undefined;
    return m ? { cents: m.cents, currency: currencyOnSite(m.text, host) } : null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v) || depth > 1) return null;
  const o = v as Json;
  for (const k of VALUE_KEYS) {
    const hit = sureAmount(o[k], host, depth + 1);
    if (!hit) continue;
    const cur = o.currency ?? o.currencyCode ?? o.currency_code;
    return { cents: hit.cents, currency: typeof cur === "string" && /^[A-Z]{3}$/.test(cur) ? cur : hit.currency };
  }
  return null;
}

const ID_KEYS = ["product_id", "productId", "id", "sku", "itemId", "item_id"];

/** The parts of a link that can be a product number: long, and with digits in them. */
function idsInLink(pageUrl: string): Set<string> {
  const u = new URL(pageUrl);
  return new Set([...u.pathname.split("/"), ...u.searchParams.values()].filter((p) => p.length >= 6 && /^[\w-]*\d[\w-]*$/.test(p)));
}

/**
 * Shops built as web apps (TikTok Shop, for one) ship the page's data as JSON. Only this product's
 * entry counts: the one with the product number from the link, or else the one with its name.
 */
export function embeddedPrice($: $, names: (string | null | undefined)[], pageUrl: string): PriceReading | null {
  const host = new URL(pageUrl).hostname;
  const ids = idsInLink(pageUrl);
  let byName: PriceReading | null = null;
  for (const el of $('script[type="application/json"], script#__NEXT_DATA__').toArray()) {
    const text = $(el).text();
    if (text.length > 3_000_000 || !/price/i.test(text)) continue;
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      continue;
    }
    const todo: unknown[] = [data];
    for (let i = 0; i < todo.length && i < 60_000; i++) {
      const node = todo[i];
      if (!node || typeof node !== "object") continue;
      if (!Array.isArray(node)) {
        const o = node as Json;
        const sameId = ids.size > 0 && ID_KEYS.some((k) => (typeof o[k] === "string" || typeof o[k] === "number") && ids.has(String(o[k])));
        const name = [o.name, o.title, o.productName, o.displayName].find((n) => typeof n === "string") as string | undefined;
        if (sameId || (!byName && name && names.some((n) => sameName(name, n)))) {
          for (const k of SELL_KEYS) {
            const hit = sureAmount(o[k], host);
            if (!hit?.cents) continue;
            const reading = { ...hit, listCents: null, weight: 4 };
            if (sameId) return reading;
            byName = reading;
            break;
          }
        }
      }
      for (const v of Object.values(node)) if (v && typeof v === "object") todo.push(v);
    }
  }
  return byName;
}
