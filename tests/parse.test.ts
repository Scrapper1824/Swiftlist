import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { currencyFromText, parsePrice, parseProduct } from "../server/scraper/parse";
import { isPrivateAddress } from "../server/scraper/safeFetch";
import { normalizeUrl } from "../server/scraper/index";

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");

describe("parsePrice", () => {
  it.each([
    ["$1,299.99", 129999], ["1.299,99 €", 129999], ["49", 4900], ["12,50", 1250],
    ["£ 3,000", 300000], ["USD 19.5", 1950], [24.99, 2499], ["free", null], [null, null],
  ])("%s → %s", (input, cents) => expect(parsePrice(input)).toBe(cents));
});

describe("currencyFromText", () => {
  it("reads codes and symbols", () => {
    expect(currencyFromText("$12")).toBe("USD");
    expect(currencyFromText("12 €")).toBe("EUR");
    expect(currencyFromText("C$ 40")).toBe("CAD");
    expect(currencyFromText("price gbp 4")).toBe("GBP");
  });
});

describe("parseProduct", () => {
  it("reads Open Graph product tags (Shopify style)", () => {
    const p = parseProduct(fixture("shopify.html"), "https://www.allbirds.com/products/mens-tree-runners");
    expect(p).toEqual({
      title: "Men's Tree Runners", priceCents: 9800, listPriceCents: null, currency: "USD",
      imageUrl: "https://cdn.shopify.com/s/files/tree-runner.png?v=1", storeName: "Allbirds",
    });
  });

  it("reads JSON-LD products inside @graph with AggregateOffer", () => {
    const p = parseProduct(fixture("jsonld-graph.html"), "https://www.lego.com/en-us/product/x");
    expect(p.title).toBe("Millennium Falcon™");
    expect(p.priceCents).toBe(84999);
    expect(p.currency).toBe("USD");
    expect(p.imageUrl).toBe("https://www.lego.com/cdn/falcon.jpg");
    expect(p.storeName).toBe("LEGO.com US");
  });

  it("uses the Amazon adapter", () => {
    const p = parseProduct(fixture("amazon.html"), "https://www.amazon.com/dp/B0BDHWDR12");
    expect(p.title).toBe("Apple AirPods Pro (2nd Generation) Wireless Ear Buds");
    expect(p.priceCents).toBe(18999);
    expect(p.currency).toBe("USD");
    expect(p.imageUrl).toBe("https://m.media-amazon.com/images/I/large.jpg");
    expect(p.storeName).toBe("Amazon");
  });

  it("falls back to microdata and relative images", () => {
    const p = parseProduct(fixture("euro-microdata.html"), "https://shop.example.de/p/1");
    expect(p.title).toBe("Kaffeemaschine Deluxe");
    expect(p.priceCents).toBe(129995);
    expect(p.currency).toBe("EUR");
    expect(p.imageUrl).toBe("https://shop.example.de/img/kaffee.webp");
    expect(p.storeName).toBe("Example");
  });

  it("copes with a page that has nothing useful", () => {
    const p = parseProduct("<html><head><title> Hello </title></head></html>", "https://www.target.com/x");
    expect(p).toMatchObject({ title: "Hello", priceCents: null, currency: null, imageUrl: null, storeName: "Target" });
  });
});

describe("SSRF guard", () => {
  it.each(["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.20.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"])(
    "blocks %s", (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "151.101.1.69", "2606:4700::1111"])("allows %s", (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe("normalizeUrl", () => {
  it("strips tracking parameters and hashes", () => {
    expect(normalizeUrl("https://shop.com/p?id=1&utm_source=x&fbclid=y#reviews")).toBe("https://shop.com/p?id=1");
  });
});

describe("original (regular) price of sale items", () => {
  const page = (head: string, body = "") => `<html><head>${head}</head><body><h1>Thing</h1>${body}</body></html>`;
  const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

  it("reads a schema.org ListPrice / StrikethroughPrice", () => {
    const p = parseProduct(page(ld({
      "@type": "Product", name: "Bespoke AI Dishwasher",
      offers: {
        "@type": "Offer", price: "999.00", priceCurrency: "USD",
        priceSpecification: [
          { "@type": "UnitPriceSpecification", priceType: "https://schema.org/StrikethroughPrice", price: "1399.00", priceCurrency: "USD" },
        ],
      },
    })), "https://www.samsung.com/us/x");
    expect(p).toMatchObject({ priceCents: 99900, listPriceCents: 139900, currency: "USD" });
  });

  it("never takes the struck-through price as the selling price", () => {
    const p = parseProduct(page(ld({
      "@type": "Product", name: "Hood",
      offers: {
        "@type": "Offer", priceCurrency: "USD",
        priceSpecification: [
          { "@type": "UnitPriceSpecification", priceType: "ListPrice", price: 1299 },
          { "@type": "UnitPriceSpecification", price: 899 },
        ],
      },
    })), "https://shop.example.com/p");
    expect(p).toMatchObject({ priceCents: 89900, listPriceCents: 129900 });
  });

  it("reads product:sale_price next to product:price", () => {
    const p = parseProduct(page(`
      <meta property="product:price:amount" content="129.99"><meta property="product:price:currency" content="USD">
      <meta property="product:sale_price:amount" content="99.99">`), "https://shop.example.com/p");
    expect(p).toMatchObject({ priceCents: 9999, listPriceCents: 12999 });
  });

  it("reads product:original_price", () => {
    const p = parseProduct(page(`
      <meta property="product:price:amount" content="40"><meta property="product:original_price:amount" content="55">`), "https://shop.example.com/p");
    expect(p).toMatchObject({ priceCents: 4000, listPriceCents: 5500 });
  });

  it("reads a Shopify theme's crossed-out regular price", () => {
    const p = parseProduct(page(`<meta property="og:price:amount" content="30.00">`, `
      <div class="price price--on-sale"><div class="price__sale">
        <span class="visually-hidden">Regular price</span><s class="price-item price-item--regular">$45.00</s>
        <span class="price-item price-item--sale">$30.00</span></div></div>`), "https://shop.example.com/products/x");
    expect(p).toMatchObject({ priceCents: 3000, listPriceCents: 4500 });
  });

  it("reads Amazon's List Price next to a deal", () => {
    const p = parseProduct(page("", `
      <span id="productTitle">Headphones</span>
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">$248.00</span></span>
        <span class="basisPrice">List Price: <span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">$399.99</span></span></span>
      </div>`), "https://www.amazon.com/dp/B0X");
    expect(p).toMatchObject({ priceCents: 24800, listPriceCents: 39999, currency: "USD" });
  });

  it("ignores other products' crossed-out prices on an Amazon page", () => {
    const p = parseProduct(page("", `
      <span id="productTitle">Popspresso 58.35mm Espresso Tamper</span>
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">$29.99</span></span>
      </div>
      <div id="sims-consolidated"><div class="a-section">
        Compare with similar items
        <span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">$325.00</span></span>
      </div></div>
      <div id="listPrice">$325.00</div>`), "https://www.amazon.com/dp/B0TAMPER");
    expect(p).toMatchObject({ priceCents: 2999, listPriceCents: null });
  });

  it("ignores an unlabelled or hidden crossed-out price in Amazon's price box", () => {
    const unlabelled = parseProduct(page("", `
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">$29.99</span></span>
        <div><span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">$39.99</span></span></div>
      </div>`), "https://www.amazon.com/dp/B0X");
    expect(unlabelled.listPriceCents).toBeNull();
    const hidden = parseProduct(page("", `
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">$29.99</span></span>
        <span class="basisPrice aok-hidden">List Price: <span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">$39.99</span></span></span>
      </div>`), "https://www.amazon.com/dp/B0X");
    expect(hidden.listPriceCents).toBeNull();
  });

  it("reads Amazon's Typical price", () => {
    const p = parseProduct(page("", `
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">$29.99</span></span>
        <div class="a-section"><span class="a-size-small">Typical price: </span><span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">$39.99</span></span></div>
      </div>`), "https://www.amazon.com/dp/B0X");
    expect(p.listPriceCents).toBe(3999);
  });

  it("shows big discounts too, when the store really marks them", () => {
    const p = parseProduct(page(`
      <meta property="product:price:amount" content="29.99"><meta property="product:original_price:amount" content="325">`), "https://shop.example.com/p");
    expect(p.listPriceCents).toBe(32500);
  });

  it("drops a regular price that isn't above the price", () => {
    const p = parseProduct(page(`
      <meta property="product:price:amount" content="40"><meta property="product:original_price:amount" content="40">`), "https://shop.example.com/p");
    expect(p.listPriceCents).toBeNull();
  });

  it("has no regular price when the item isn't on sale", () => {
    expect(parseProduct(fixture("jsonld-graph.html"), "https://www.lego.com/en-us/product/x").listPriceCents).toBeNull();
    expect(parseProduct(fixture("amazon.html"), "https://www.amazon.com/dp/B0BDHWDR12").listPriceCents).toBeNull();
  });
});

describe("Amazon buy box (pages as Amazon served them in December 2026)", () => {
  const amazon = (name: string, asin: string) => parseProduct(fixture(name), `https://www.amazon.com/dp/${asin}`);

  it("reads the price and list price from the main price box, not other products on the page", () => {
    // v1.4.1 missed the $449.99 list price; older versions showed another product's $174.08.
    expect(amazon("amazon-crispi.html", "B0H52Y63RJ")).toMatchObject({
      title: "Ninja Crispi™ Microwave & Air Fryer, FusionCrisp™, 14-in-1, Black",
      priceCents: 34999, listPriceCents: 44999, currency: "USD", storeName: "Amazon",
    });
  });

  it("uses the new offer the buy box shows, not the hidden used one", () => {
    expect(amazon("amazon-dz401.html", "B096X9LGJ1")).toMatchObject({ priceCents: 17999, listPriceCents: 22999, currency: "USD" });
  });

  it("reads a used-only offer, with no list price", () => {
    expect(amazon("amazon-used-only.html", "B0DS2WQZ2M")).toMatchObject({ priceCents: 649999, listPriceCents: null, currency: "USD" });
    expect(amazon("amazon-used-only-2.html", "B0DS2WQZ2M")).toMatchObject({ priceCents: 649999, listPriceCents: null, currency: "USD" });
  });

  it("gives no price rather than a wrong one when the buy box has none", () => {
    const html = fixture("amazon-used-only-2.html")
      .replace(/<div id="rightCol">[\s\S]*?<div id="availability">/, '<div id="rightCol"><div id="availability">');
    expect(parseProduct(html, "https://www.amazon.com/dp/B0DS2WQZ2M").priceCents).toBeNull();
  });
});
