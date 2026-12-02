import { onlyIfHigher, type ProductMeta } from "./parse.js";

/**
 * Shopify powers a huge share of online stores, and every one of them serves a product's
 * data as JSON at `/products/<handle>.js`. That endpoint is far lighter than the page,
 * is rarely behind bot checks, and knows each variant's own price and picture.
 */

/** Returns the `/products/<handle>.js` URL for a Shopify-style product link, or null. */
export function shopifyJsonUrl(pageUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(pageUrl);
  } catch {
    return null;
  }
  // Optional locale prefix (/en-ca) and collection path (/collections/x) before /products/<handle>.
  const m = u.pathname.match(/^((?:\/[a-z]{2}(?:-[a-z]{2})?)?)(?:\/collections\/[^/]+)?\/products\/([^/?#.]+)\/?$/i);
  if (!m) return null;
  return `${u.origin}${m[1]}/products/${m[2]}.js`;
}

/**
 * The currency a Shopify page shows its prices in. Stores that sell abroad (Shopify Markets) convert
 * prices for each visitor, so a European shop shows a US visitor dollars, while its og:price tags
 * and /meta.json still name the shop's own currency. The product JSON uses the visitor's currency.
 */
export function shopifyActiveCurrency(html: string): string | null {
  const m = html.slice(0, 600_000).match(/Shopify\.currency\s*=\s*\{[^}]*?"active"\s*:\s*"([A-Z]{3})"/);
  return m ? m[1] : null;
}

/** True when the page HTML was rendered by Shopify. */
export function looksLikeShopify(html: string): boolean {
  return /cdn\.shopify\.com|Shopify\.shop\s*=|shopify-digital-wallet|\/cdn\/shop\//.test(html.slice(0, 400_000));
}

type ShopifyImage = string | { src?: string } | null | undefined;
type ShopifyVariant = {
  id: number | string;
  title?: string;
  public_title?: string | null;
  price?: number | string;
  compare_at_price?: number | string | null;
  available?: boolean;
  featured_image?: ShopifyImage;
};
type ShopifyProduct = {
  title?: string;
  price?: number | string;
  compare_at_price?: number | string | null;
  featured_image?: ShopifyImage;
  images?: ShopifyImage[];
  variants?: ShopifyVariant[];
};

const imgSrc = (img: ShopifyImage): string | null => {
  const s = typeof img === "string" ? img : img?.src;
  if (!s) return null;
  return s.startsWith("//") ? `https:${s}` : s;
};

/** The `.js` endpoint gives integer cents; the `.json` one gives "12.00" strings. */
const toCents = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  if (typeof v === "string" && /^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 100) || null;
  return null;
};

/** Reads a `/products/<handle>.js` payload, using the variant picked in the link when there is one. */
export function parseShopifyProduct(json: unknown, variantId: string | null): Partial<ProductMeta> | null {
  if (!json || typeof json !== "object") return null;
  const p = json as ShopifyProduct;
  if (typeof p.title !== "string" || !Array.isArray(p.variants)) return null;
  const variant =
    (variantId && p.variants.find((v) => String(v.id) === variantId)) ||
    p.variants.find((v) => v.available) ||
    p.variants[0];
  const chosen = Boolean(variantId && variant && String(variant.id) === variantId);
  const variantName = variant?.public_title ?? (variant?.title !== "Default Title" ? variant?.title : null);
  const priceCents = toCents(variant?.price) ?? toCents(p.price);
  // compare_at_price is the store's own "was" price, shown struck through on sale items.
  const listPriceCents = onlyIfHigher(
    variant ? toCents(variant.compare_at_price) : toCents(p.compare_at_price), priceCents,
  );
  return {
    title: chosen && variantName ? `${p.title} - ${variantName}` : p.title,
    priceCents,
    listPriceCents,
    imageUrl: (chosen ? imgSrc(variant?.featured_image) : null) ?? imgSrc(p.featured_image) ?? imgSrc(p.images?.[0]),
  };
}
