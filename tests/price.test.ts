import { describe, expect, it } from "vitest";
import { findMoney } from "../server/scraper/money";
import { parseProduct } from "../server/scraper/parse";

const page = (head: string, body = "") => `<html><head>${head}</head><body>${body}</body></html>`;
const ld = (o: unknown) => `<script type="application/ld+json">${typeof o === "string" ? o : JSON.stringify(o)}</script>`;
const read = (head: string, body = "", url = "https://shop.example.com/product/thing/") => parseProduct(page(head, body), url);
const woo = (amount: string) => `<span class="woocommerce-Price-amount amount"><bdi><span class="woocommerce-Price-currencySymbol">$</span>${amount}</bdi></span>`;
const readingTime = `<meta name="twitter:label1" content="Est. reading time"><meta name="twitter:data1" content="1 minute">`;

describe("findMoney", () => {
  it.each([
    ["$8.34", [834]], ["1.299,99 €", [129999]], ["1.299 €", [129900]], ["1 299,00 kr", [129900]], ["CHF 1’299.00", [129900]],
    ["$5.00 – $10.00", [500, 1000]], ["Rs. 1,499", [149900]], ["£3,000", [300000]],
    ["1 minute", []], ["18-Pack", []], ["4.8 (120)", []], ["", []],
  ])("%s", (text, cents) => expect(findMoney(text).map((m) => m.cents)).toEqual(cents));
});

describe("WooCommerce pages", () => {
  const body = `
    <header class="site-header"><div class="mini-cart"><span class="price">${woo("0.00")}</span></div></header>
    <div class="product type-product"><div class="summary entry-summary">
      <h1 class="product_title entry-title">Scent Killer® Gold® Dryer Sheets</h1>
      <p class="price">${woo("8.34")}</p><form class="cart"><button>Add to cart</button></form></div>
      <section class="related products"><h2>Related products</h2><ul class="products">
        <li class="product"><a href="/x"><h2>Spray</h2><span class="price">${woo("14.99")}</span></a></li></ul></section></div>`;

  it("doesn't take the reading time for the price", () => {
    expect(read(readingTime, body)).toMatchObject({ priceCents: 834, listPriceCents: null, currency: "USD" });
  });

  it("gives no price when the reading time is all there is", () => {
    expect(read(readingTime, "<h1>Dryer Sheets</h1>")).toMatchObject({ priceCents: null, currency: null });
  });

  it("still reads a Twitter card that says it is a price", () => {
    expect(read(`<meta name="twitter:label1" content="Price"><meta name="twitter:data1" content="$8.34">`)).toMatchObject({ priceCents: 834, currency: "USD" });
    expect(read(`${readingTime}<meta name="twitter:label2" content="Price"><meta name="twitter:data2" content="$8.34">`).priceCents).toBe(834);
  });

  it("reads a sale", () => {
    const p = read("", `<h1>Hat</h1><p class="price"><del aria-hidden="true">${woo("20.00")}</del> <span class="screen-reader-text">Original price was: $20.00.</span>
      <ins aria-hidden="true">${woo("15.00")}</ins><span class="screen-reader-text">Current price is: $15.00.</span></p>`);
    expect(p).toMatchObject({ priceCents: 1500, listPriceCents: 2000 });
  });

  it("uses the size picked in the link", () => {
    const vars = JSON.stringify([
      { variation_id: 1, attributes: { attribute_pa_size: "small" }, display_price: 5, display_regular_price: 5 },
      { variation_id: 2, attributes: { attribute_pa_size: "large" }, display_price: 9.5, display_regular_price: 12 },
    ]).replace(/"/g, "&quot;");
    const html = `<h1>Hat</h1><p class="price">${woo("5.00")} – ${woo("9.50")}</p><form class="variations_form cart" data-product_variations="${vars}"></form>`;
    expect(read("", html, "https://shop.example.com/product/hat/?attribute_pa_size=large")).toMatchObject({ priceCents: 950, listPriceCents: 1200, currency: "USD" });
    expect(read("", html).priceCents).toBe(500);
  });
});

describe("JSON-LD", () => {
  const offer = (price: unknown, more = {}) => ({ "@type": "Offer", price, priceCurrency: "USD", ...more });

  it("reads JSON with raw line breaks and trailing commas", () => {
    expect(read(ld(`{"@type":"Product","name":"Mug","description":"Two\nlines","offers":{"@type":"Offer","price":"12.50","priceCurrency":"USD",},}`)).priceCents).toBe(1250);
  });

  it("picks this page's product, not a related one listed first", () => {
    const p = read(ld([{ "@type": "Product", name: "Teapot", offers: offer(60) }, { "@type": "Product", name: "Blue Mug", offers: offer(12) }]), "<h1>Blue Mug</h1>");
    expect(p).toMatchObject({ title: "Blue Mug", priceCents: 1200 });
  });

  it("reads schema.org types written as addresses", () => {
    expect(read(ld({ "@type": "http://schema.org/Product", name: "Mug", offers: offer(12) })).priceCents).toBe(1200);
  });

  it("picks the offer in the link, else the first in stock", () => {
    const offers = [
      offer(10, { url: "/product/thing/?sku=a", availability: "https://schema.org/OutOfStock" }),
      offer(20, { url: "/product/thing/?sku=b", availability: "https://schema.org/InStock" }),
      offer(30, { url: "/product/thing/?sku=c", availability: "https://schema.org/InStock" }),
    ];
    const head = ld({ "@type": "Product", name: "Mug", offers });
    expect(read(head).priceCents).toBe(2000);
    expect(read(head, "", "https://shop.example.com/product/thing/?sku=c").priceCents).toBe(3000);
  });

  it("skips a zero, a members' price and a price per unit", () => {
    const head = ld({ "@type": "Product", name: "Soap", offers: { "@type": "Offer", price: 0, priceCurrency: "USD", priceSpecification: [
      { price: 1.2, referenceQuantity: { value: 100, unitCode: "MLT" } }, { price: 7, validForMemberTier: { name: "Gold" } }, { price: 9 }] } });
    expect(read(head).priceCents).toBe(900);
  });
});

describe("prices only shown on the page", () => {
  it.each([
    ["whole and cents apart", `<div class="product-price">$8<sup>34</sup></div>`, 834, null],
    ["class for the old price", `<div class="price-box"><span class="old-price">$50.00</span><span class="special-price">$35.00</span></div>`, 3500, 5000],
    ["regular price without a sale", `<div class="price"><span class="price-item price-item--regular">$45.00</span></div>`, 4500, null],
    ["regular price with a sale", `<div class="price"><span class="regular">$45.00</span> <span class="sale">$30.00</span></div>`, 3000, 4500],
    ["savings first", `<div class="price-wrap">Save $10.00 <b>$25.00</b></div>`, 2500, null],
    ["monthly payments", `<div class="price-wrap"><b>$600.00</b> or 4 payments of $150.00</div>`, 60000, null],
    ["monthly payments first", `<div class="price-wrap">$50/mo or <b>$600.00</b></div>`, 60000, null],
    ["labelled now", `<div class="price">Was $30.00 Now $20.00</div>`, 2000, null],
    ["test id", `<span data-testid="current-price">$19.00</span>`, 1900, null],
  ])("%s", (_, html, cents, list) => {
    expect(read("", `<h1>Thing</h1>${html}`)).toMatchObject({ priceCents: cents, listPriceCents: list, currency: "USD" });
  });

  it("ignores shipping offers, carts and other products", () => {
    const p = read("", `
      <div class="promo-bar"><span class="price">$50.00</span></div>
      <h1>Thing</h1>
      <div class="you-may-also-like recommendations"><span class="price">$5.00</span></div>
      <div class="product-card"><span class="price">$6.00</span></div>
      <footer><span class="price">$7.00</span></footer>`);
    expect(p.priceCents).toBeNull();
  });

  it("reads euro prices and a Canadian store's dollars", () => {
    expect(read("", `<h1>Ding</h1><div class="price">1.299,00 €</div>`)).toMatchObject({ priceCents: 129900, currency: "EUR" });
    expect(read("", `<h1>Thing</h1><div class="price">$12.00</div>`, "https://shop.example.ca/p/1")).toMatchObject({ priceCents: 1200, currency: "CAD" });
  });
});

describe("when places disagree", () => {
  it("two places that agree beat stale structured data", () => {
    const head = ld({ "@type": "Product", name: "Thing", offers: { price: 99, priceCurrency: "USD" } }) + `<meta property="product:price:amount" content="79">`;
    expect(read(head, `<h1>Thing</h1><div class="price">$79.00</div>`)).toMatchObject({ priceCents: 7900, currency: "USD" });
  });

  it("one odd number on the page doesn't beat structured data", () => {
    const head = ld({ "@type": "Product", name: "Thing", offers: { price: 99, priceCurrency: "USD" } });
    expect(read(head, `<h1>Thing</h1><div class="price">$79.00</div>`).priceCents).toBe(9900);
  });
});

describe("data inside scripts", () => {
  it("reads what the store reports to analytics", () => {
    expect(read(`<script>gtag("event", "view_item", {currency: "USD", value: 8.34, items: []});</script>`, "<h1>Thing</h1>")).toMatchObject({ priceCents: 834, currency: "USD" });
    expect(read(`<script>gtag("event", "view_item_list", {value: 8.34});</script>`, "<h1>Thing</h1>").priceCents).toBeNull();
  });

  it("reads web app data for this product only, and never guesses whether 834 is cents", () => {
    const data = (price: unknown) => `<meta property="og:title" content="Blue Mug"><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: { other: { name: "Teapot", price: 60.5 }, product: { name: "Blue Mug", price } } })}</script>`;
    expect(read(data({ value: 12.5, currency: "GBP" }))).toMatchObject({ priceCents: 1250, currency: "GBP" });
    expect(read(data(834)).priceCents).toBeNull();
  });
});

describe("TikTok Shop (page data as served in December 2026)", () => {
  // The tags and the page data give the product different names, and no element is marked as a price.
  const page = (price: object) => `<html><head>
    <meta property="og:title" content="Ezzomy Touchless Automatic Dustpan Vacuum Cleaner - TikTok Shop">
    <script id="__MODERN_ROUTER_DATA__" type="application/json">${JSON.stringify({ loaderData: { page: { page_config: { components_map: [
      { component_data: { products: [{ product_id: "1729386090154136234", title: "Wyze Cordless Vacuum S", price: { real_price: "$181.99", currency: "USD" } }] } },
      { component_data: { product_info: { product_id: "1732417640570327323", title: "Ezzomy Touchless Vacuum Dustpan, 26000Pa Suction", price,
        skus: [{ sku_id: "1", price: { sale_price_decimal: "189.99", currency_name: "USD" } }], logistic: { shipping_fee: { price_str: "$5.99" } } } } },
    ] } } } })}</script></head><body><h1><span>HOLIDAY HAUL</span>Ezzomy Touchless Vacuum Dustpan</h1><div class="flex"><span>$</span><span>183</span><span>.99</span></div></body></html>`;
  const single = { is_interval_price: false, real_price: "$183.99", currency: "USD", currency_symbol: "$", min_sku_price: "183.99", min_sku_original_price: "199.99" };

  it.each(["https://shop.tiktok.com/us/pdp/1732417640570327323", "https://shop.tiktok.com/us/pdp/ezzomy-touchless-vacuum/1732417640570327323?source=product_detail", "https://www.tiktok.com/view/product/1732417640570327323"])(
    "finds the product by the number in %s", (url) => expect(parseProduct(page(single), url)).toMatchObject({ priceCents: 18399, currency: "USD" }));

  it("uses the lowest price of a range", () => {
    const range = { is_interval_price: true, real_price: "$92.99 - 139.99", currency: "USD", min_sku_price: "92.99", max_sku_price: "139.99" };
    expect(parseProduct(page(range), "https://shop.tiktok.com/us/pdp/1732417640570327323").priceCents).toBe(9299);
  });

  it("never uses a suggested product's price", () => {
    expect(parseProduct(page({}), "https://shop.tiktok.com/us/pdp/1732417640570327323").priceCents).toBeNull();
  });
});
