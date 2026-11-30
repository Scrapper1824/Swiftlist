import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AmazonImportError, canonicalListUrl, checkAmazonListUrl, fetchAmazonList, fullSizeImage, parseAmazonListPage, parseSavedAmazonList,
} from "../server/scraper/amazonList";
import type { FetchResult } from "../server/scraper/safeFetch";

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
const LIST = "https://www.amazon.com/hz/wishlist/ls/3ABCDEF12GHIJ?ref_=wl_share";

function fakeFetcher(pages: Record<string, { status?: number; html: string; url?: string }>) {
  const calls: string[] = [];
  const fn = async (url: string): Promise<FetchResult> => {
    calls.push(url);
    const key = Object.keys(pages).find((k) => url.includes(k));
    if (!key) throw new Error(`unexpected fetch ${url}`);
    const p = pages[key];
    return { url: p.url ?? url, status: p.status ?? 200, contentType: "text/html", body: Buffer.from(p.html) };
  };
  return Object.assign(fn, { calls });
}

describe("checkAmazonListUrl", () => {
  it.each([
    LIST,
    "amazon.com/hz/wishlist/ls/3ABCDEF12GHIJ",
    "https://www.amazon.co.uk/gp/registry/wishlist/3ABCDEF12GHIJ/ref=cm_wl",
    "https://www.amazon.de/registry/wishlist/3ABCDEF12GHIJ",
    "https://a.co/d/abc123",
  ])("accepts %s", (u) => expect(() => checkAmazonListUrl(u)).not.toThrow());

  it.each([
    "https://www.amazon.com/dp/B0BDHWDR12",
    "https://www.amazon.evil.com/hz/wishlist/ls/3ABCDEF12GHIJ",
    "https://example.com/hz/wishlist/ls/3ABCDEF12GHIJ",
    "not a link at all",
  ])("rejects %s", (u) => expect(() => checkAmazonListUrl(u)).toThrow(AmazonImportError));

  it("builds a canonical first-page link", () => {
    expect(canonicalListUrl(checkAmazonListUrl("https://www.amazon.co.uk/gp/registry/wishlist/3abcdef12ghij/ref=x")))
      .toBe("https://www.amazon.co.uk/hz/wishlist/ls/3ABCDEF12GHIJ?filter=unpurchased&sort=default&viewType=list");
  });
});

describe("fullSizeImage", () => {
  it("drops Amazon's thumbnail size token", () => {
    expect(fullSizeImage("https://m.media-amazon.com/images/I/61SUj2aKoEL._SS135_.jpg")).toBe("https://m.media-amazon.com/images/I/61SUj2aKoEL.jpg");
    expect(fullSizeImage("https://m.media-amazon.com/images/I/71abc._AC_UL300_SR300,200_.png")).toBe("https://m.media-amazon.com/images/I/71abc.png");
    expect(fullSizeImage("data:image/gif;base64,R0lG")).toBeNull();
  });
});

describe("parseAmazonListPage", () => {
  it("reads items, prices, pictures, comments and the next page", () => {
    const page = parseAmazonListPage(fixture("amazon-wishlist.html"), LIST);
    expect(page.listName).toBe("Birthday Ideas");
    expect(page.nextUrl).toBe("https://www.amazon.com/hz/wishlist/slv/items?filter=unpurchased&paginationToken=TOKEN1&itemsLayout=LIST&sort=default&type=wishlist&lek=abc");
    expect(page.items).toEqual([
      {
        key: "B0BDHWDR12", title: "Apple AirPods Pro (2nd Generation)", url: "https://www.amazon.com/dp/B0BDHWDR12",
        priceCents: 18999, currency: "USD", imageUrl: "https://m.media-amazon.com/images/I/61SUj2aKoEL.jpg",
        note: "White please!", quantity: 2,
      },
      {
        key: "B07XJ8C8F5", title: "Kindle Paperwhite", url: "https://www.amazon.com/dp/B07XJ8C8F5",
        priceCents: null, currency: null, imageUrl: "https://m.media-amazon.com/images/I/71abc.png", note: "", quantity: 1,
      },
    ]);
  });

  it("stops at the end-of-list marker", () => {
    expect(parseAmazonListPage(fixture("amazon-wishlist-page2.html"), "https://www.amazon.com/hz/wishlist/slv/items").nextUrl).toBeNull();
  });

  it("uses the store's currency when the price text has none", () => {
    const html = fixture("amazon-wishlist.html").replace("$189.99</span>", "189,99</span>");
    expect(parseAmazonListPage(html, "https://www.amazon.de/hz/wishlist/ls/3ABCDEF12GHIJ").items[0]).toMatchObject({ priceCents: 18999, currency: "EUR" });
  });

  it("recognises a robot check", () => {
    expect(() => parseAmazonListPage(fixture("amazon-captcha.html"), LIST)).toThrow(/robot check/);
  });
});

describe("fetchAmazonList", () => {
  it("follows the show-more pages and drops duplicates", async () => {
    const f = fakeFetcher({
      "/hz/wishlist/ls/": { html: fixture("amazon-wishlist.html") },
      TOKEN1: { html: fixture("amazon-wishlist-page2.html") },
    });
    const r = await fetchAmazonList(LIST, f);
    expect(r.partial).toBe(false);
    expect(r.listName).toBe("Birthday Ideas");
    expect(r.items.map((i) => i.key)).toEqual(["B0BDHWDR12", "B07XJ8C8F5", "B08G4ZS4NP"]);
    expect(f.calls).toHaveLength(2);
  });

  it("keeps what it has when a later page fails", async () => {
    const f = fakeFetcher({
      "/hz/wishlist/ls/": { html: fixture("amazon-wishlist.html") },
      TOKEN1: { status: 503, html: "" },
    });
    const r = await fetchAmazonList(LIST, f);
    expect(r.partial).toBe(true);
    expect(r.items).toHaveLength(2);
  });

  it("explains a blocked first page", async () => {
    const f = fakeFetcher({ "/hz/wishlist/ls/": { status: 503, html: "" } });
    await expect(fetchAmazonList(LIST, f)).rejects.toMatchObject({ code: "blocked" });
    const g = fakeFetcher({ "/hz/wishlist/ls/": { html: fixture("amazon-captcha.html") } });
    await expect(fetchAmazonList(LIST, g)).rejects.toMatchObject({ code: "blocked" });
  });

  it("explains a private list", async () => {
    const f = fakeFetcher({ "/hz/wishlist/ls/": { html: "<html><form name=\"signIn\"></form></html>", url: "https://www.amazon.com/ap/signin?x" } });
    await expect(fetchAmazonList(LIST, f)).rejects.toMatchObject({ code: "private" });
  });

  it("resolves a.co short links before reading the list", async () => {
    const f = fakeFetcher({
      "a.co/d/": { html: "", url: "https://www.amazon.com/hz/wishlist/ls/3ABCDEF12GHIJ?ref_=cm_sw" },
      "/hz/wishlist/ls/": { html: fixture("amazon-wishlist.html").replace(/<form class="scroll-state">.*<\/form>/, "") },
    });
    const r = await fetchAmazonList("https://a.co/d/abc123", f);
    expect(r.items).toHaveLength(2);
  });

  it("refuses a short link that lands somewhere else", async () => {
    const f = fakeFetcher({ "a.co/d/": { html: "", url: "https://www.amazon.com/dp/B0BDHWDR12" } });
    await expect(fetchAmazonList("https://a.co/d/abc123", f)).rejects.toMatchObject({ code: "not-a-list" });
  });
});

describe("phone layout", () => {
  it("reads the mobile list page Amazon serves to phones", () => {
    const r = parseSavedAmazonList(fixture("amazon-wishlist-mobile.html"));
    expect(r.listName).toBe("Christmas/Birthday");
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({
      key: "B08MWKDR4Q", title: 'Pizza Steel PRO 1/4" Thick Square Baking Steel', url: "https://www.amazon.com/dp/B08MWKDR4Q",
      priceCents: 7499, currency: "USD", quantity: 1,
    });
    expect(r.items[0].imageUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(r.items[1]).toMatchObject({ key: "B0DHXBF78D", priceCents: null, currency: null, imageUrl: null });
  });
});

describe("parseSavedAmazonList", () => {
  it("reads a page saved from the browser, using its canonical store", () => {
    const r = parseSavedAmazonList(fixture("amazon-wishlist.html"));
    expect(r.items[0].url).toBe("https://www.amazon.com/dp/B0BDHWDR12");
  });
  it("says so when the file has no list items", () => {
    expect(() => parseSavedAmazonList("<html><body>hello</body></html>")).toThrow(/couldn't find any wish list items/);
  });
});
