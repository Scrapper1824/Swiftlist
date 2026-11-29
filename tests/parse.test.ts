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
      title: "Men's Tree Runners", priceCents: 9800, currency: "USD",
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
