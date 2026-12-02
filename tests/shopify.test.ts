import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseShopifyProduct, shopifyJsonUrl } from "../server/scraper/shopify";

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
const productJson = JSON.parse(fixture("shopify-product.json"));

vi.mock("../server/config.js", () => ({ imagesDir: "/tmp" }));
const safeFetch = vi.fn();
const browserFetch = vi.fn(async (..._a: unknown[]) => null as unknown);
vi.mock("../server/scraper/browser.js", () => ({ browserFetch: (...a: unknown[]) => browserFetch(...a) }));
vi.mock("../server/scraper/safeFetch.js", () => ({ safeFetch: (...a: unknown[]) => safeFetch(...a) }));

const reply = (status: number, contentType: string, body: string, url = "") => ({
  url, status, contentType, body: Buffer.from(body),
});

describe("shopifyJsonUrl", () => {
  it.each([
    ["https://www.wholelattelove.com/products/gaggia-classic-e24?variant=1", "https://www.wholelattelove.com/products/gaggia-classic-e24.js"],
    ["https://shop.example.com/collections/sale/products/mug/", "https://shop.example.com/products/mug.js"],
    ["https://shop.example.com/en-ca/products/mug", "https://shop.example.com/en-ca/products/mug.js"],
    ["https://example.com/p/mug", null],
    ["https://example.com/products/mug/reviews", null],
  ])("%s", (input, out) => expect(shopifyJsonUrl(input)).toBe(out));
});

describe("titleFromHandle", () => {
  it.each([
    ["gaggia-classic-e24", "Gaggia Classic E24"],
    ["mens-tree-runners", "Mens Tree Runners"],
    ["caf%C3%A9-mug", "Café Mug"],
  ])("%s", async (h, out) => {
    const { titleFromHandle } = await import("../server/scraper/index");
    expect(titleFromHandle(h)).toBe(out);
  });
});

describe("parseShopifyProduct", () => {
  it("uses the variant picked in the link", () => {
    expect(parseShopifyProduct(productJson, "43085101236278")).toEqual({
      title: "Gaggia Classic Pro E24 Espresso Machine - Classic Blue / Olive Wood",
      priceCents: 59900,
      listPriceCents: null,
      imageUrl: "https://cdn.shopify.com/s/files/1/0078/9502/3675/files/GACLASSICEVOPROBLUOW-Blue-Olive-Double-EVO_1153.png?v=1727449886",
    });
  });
  it("falls back to the product without a variant", () => {
    expect(parseShopifyProduct(productJson, null)).toEqual({
      title: "Gaggia Classic Pro E24 Espresso Machine",
      priceCents: 49900,
      listPriceCents: null,
      imageUrl: "https://cdn.shopify.com/s/files/1/0078/9502/3675/files/GACLASSICPRO_1656.png?v=1764083881",
    });
  });
  it("reads compare_at_price as the regular price of a sale", () => {
    const sale = { title: "Mug", variants: [{ id: 7, title: "Default Title", price: 89900, compare_at_price: 129900, available: true }] };
    expect(parseShopifyProduct(sale, null)).toMatchObject({ priceCents: 89900, listPriceCents: 129900 });
    const json = { title: "Mug", variants: [{ id: 7, title: "Default Title", price: "899.00", compare_at_price: "1299.00" }] };
    expect(parseShopifyProduct(json, null)?.listPriceCents).toBe(129900);
  });
  it("ignores a compare_at_price that isn't above the price", () => {
    const p = { title: "Mug", variants: [{ id: 7, title: "Default Title", price: 1500, compare_at_price: 1500 }] };
    expect(parseShopifyProduct(p, null)?.listPriceCents).toBeNull();
    const q = { title: "Mug", variants: [{ id: 7, title: "Default Title", price: 1500, compare_at_price: null }] };
    expect(parseShopifyProduct(q, null)?.listPriceCents).toBeNull();
  });
  it("reads .json style string prices", () => {
    const p = parseShopifyProduct({ title: "Mug", variants: [{ id: 1, title: "Default Title", price: "12.50" }] }, null);
    expect(p?.priceCents).toBe(1250);
  });
  it("ignores anything that isn't a product", () => {
    expect(parseShopifyProduct({ error: "nope" }, null)).toBeNull();
    expect(parseShopifyProduct(null, null)).toBeNull();
  });
});

describe("scrapeProduct on Shopify stores", () => {
  const link = "https://www.wholelattelove.com/products/gaggia-classic-e24?variant=43085101236278";
  beforeEach(() => {
    safeFetch.mockReset();
    browserFetch.mockReset();
    browserFetch.mockResolvedValue(null);
    vi.resetModules();
  });

  it("still fills the item when the page itself is blocked", async () => {
    safeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith(".js") && url.includes("/products/")) return reply(200, "application/javascript", JSON.stringify(productJson));
      if (url.endsWith("/meta.json")) return reply(200, "application/json", '{"name":"Whole Latte Love","currency":"USD"}');
      return reply(403, "text/html", "<html>Access denied</html>", url + "&__shopify_bv_challenge=abc");
    });
    const { scrapeProduct } = await import("../server/scraper/index");
    const p = await scrapeProduct(link);
    expect(p).toMatchObject({
      title: "Gaggia Classic Pro E24 Espresso Machine - Classic Blue / Olive Wood",
      priceCents: 59900, currency: "USD", storeName: "Whole Latte Love",
    });
    expect(p.finalUrl).not.toContain("challenge");
    expect(p.imageUrl).toContain("Blue-Olive");
  });

  it("prefers the linked variant's price over the page's default one", async () => {
    const page = `<html><head><meta property="og:site_name" content="Whole Latte Love">
      <meta property="og:title" content="Gaggia Classic Pro E24 Espresso Machine">
      <meta property="og:image" content="https://www.wholelattelove.com/cdn/shop/files/GACLASSICPRO_1656.png">
      <meta property="og:price:amount" content="499.0"><meta property="og:price:currency" content="USD">
      <script src="https://cdn.shopify.com/s/trekkie.js"></script></head></html>`;
    safeFetch.mockImplementation(async (url: string) =>
      url.endsWith(".js") ? reply(200, "application/javascript", JSON.stringify(productJson)) : reply(200, "text/html", page, url),
    );
    const { scrapeProduct } = await import("../server/scraper/index");
    expect(await scrapeProduct(link)).toMatchObject({ priceCents: 59900, currency: "USD", storeName: "Whole Latte Love" });
  });

  it("uses the currency the store shows, not its own (Shopify Markets)", async () => {
    // A European shop showing a US visitor dollars: its price tags still say EUR.
    const eu = "https://shop.gaggimate.eu/products/gaggimate-pro-kit?variant=63750233489738";
    const page = `<html><head><meta property="og:site_name" content="GaggiMate">
      <meta property="og:title" content="GaggiMate Pro Kit">
      <meta property="og:image" content="https://shop.gaggimate.eu/cdn/shop/files/kit.png">
      <meta property="og:price:amount" content="194.00"><meta property="og:price:currency" content="EUR">
      <script>var Shopify = Shopify || {}; Shopify.shop = "gaggimate.myshopify.com"; Shopify.locale = "en";
      Shopify.currency = {"active":"USD","rate":"1.106955"}; Shopify.country = "US";</script></head></html>`;
    const product = {
      title: "GaggiMate Pro Kit", price: 19400,
      variants: [{ id: 63750233489738, title: "Gaggia Classic Pro / Evo / E24 (2019 - 2025) - M4 K-Type", price: 26600, compare_at_price: null, available: true }],
    };
    safeFetch.mockImplementation(async (url: string) =>
      url.includes("/products/") && url.endsWith(".js")
        ? reply(200, "application/javascript", JSON.stringify(product))
        : reply(200, "text/html", page, url),
    );
    const { scrapeProduct } = await import("../server/scraper/index");
    expect(await scrapeProduct(eu)).toMatchObject({ priceCents: 26600, currency: "USD", storeName: "GaggiMate" });
    // Without a variant in the link, the page's EUR tag still isn't mixed with dollar prices.
    vi.resetModules();
    const { scrapeProduct: again } = await import("../server/scraper/index");
    expect(await again(eu.split("?")[0])).toMatchObject({ priceCents: 26600, currency: "USD" });
  });

  it("asks the cart for the currency when the page is blocked", async () => {
    safeFetch.mockImplementation(async (url: string) => {
      if (url.includes("/products/") && url.endsWith(".js")) return reply(200, "application/javascript", JSON.stringify(productJson));
      if (url.endsWith("/cart.js")) return reply(200, "application/json", '{"items":[],"currency":"CAD"}');
      if (url.endsWith("/meta.json")) return reply(200, "application/json", '{"name":"Whole Latte Love","currency":"USD"}');
      return reply(403, "text/html", "<html>Access denied</html>", url);
    });
    const { scrapeProduct } = await import("../server/scraper/index");
    expect(await scrapeProduct(link)).toMatchObject({ priceCents: 59900, currency: "CAD" });
  });

  it("names the item from its link when the store blocks everything", async () => {
    safeFetch.mockImplementation(async (url: string) =>
      url.endsWith("/meta.json")
        ? reply(200, "application/json", '{"name":"Whole Latte Love","currency":"USD"}')
        : reply(url.endsWith(".js") ? 429 : 403, "application/json", '{"errors":"too many"}', url),
    );
    const { scrapeProduct, ScrapeError } = await import("../server/scraper/index");
    const err = await scrapeProduct(link).catch((e) => e);
    expect(err).toBeInstanceOf(ScrapeError);
    expect(err.message).toContain("(403)");
    expect(err.partial).toEqual({ title: "Gaggia Classic E24", storeName: "Whole Latte Love" });
  });

  it("opens blocked links in the hidden browser", async () => {
    safeFetch.mockImplementation(async (url: string) =>
      url.endsWith("/meta.json")
        ? reply(200, "application/json", '{"name":"Whole Latte Love","currency":"USD"}')
        : reply(url.endsWith(".js") ? 429 : 403, "text/html", "blocked", url),
    );
    browserFetch.mockResolvedValue({
      url: link,
      html: `<html><head><meta property="og:site_name" content="Whole Latte Love">
        <meta property="og:title" content="Gaggia Classic Pro E24 Espresso Machine">
        <meta property="og:price:amount" content="499.0"><meta property="og:price:currency" content="USD"></head></html>`,
      productJson: productJson,
    });
    const { scrapeProduct } = await import("../server/scraper/index");
    const p = await scrapeProduct(link);
    expect(browserFetch).toHaveBeenCalledWith(link, "/products/gaggia-classic-e24.js");
    expect(p).toMatchObject({
      title: "Gaggia Classic Pro E24 Espresso Machine - Classic Blue / Olive Wood",
      priceCents: 59900, currency: "USD", storeName: "Whole Latte Love",
    });
    expect(p.imageUrl).toContain("Blue-Olive");
  });

  it("ignores a browser page that is still the bot check", async () => {
    safeFetch.mockResolvedValue(reply(403, "text/html", "denied"));
    browserFetch.mockResolvedValue({ url: "https://example.com/item/42", html: "<title>Just a moment...</title>", productJson: null });
    const { scrapeProduct } = await import("../server/scraper/index");
    await expect(scrapeProduct("https://example.com/item/42")).rejects.toThrow("(403)");
  });

  it("reports the page error when nothing works", async () => {
    safeFetch.mockResolvedValue(reply(403, "text/html", "denied"));
    const { scrapeProduct } = await import("../server/scraper/index");
    await expect(scrapeProduct("https://example.com/item/42")).rejects.toThrow("(403)");
  });
});
