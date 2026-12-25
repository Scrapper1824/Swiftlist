import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import type { Browser, BrowserContext } from "playwright-core";
import { guardProxyUrl } from "./guardProxy.js";
import { isPrivateAddress } from "./safeFetch.js";

/**
 * Last resort for stores whose bot checks turn away plain requests: open the link in a
 * hidden Chromium, the way a person would, and hand back the page's HTML. Optional: when no
 * Chromium is installed (or SWIFTLIST_BROWSER=off) this quietly reports "not available".
 */

const IDLE_MS = 3 * 60_000;
const NAV_TIMEOUT = 25_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

let browserPromise: Promise<Browser | null> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let queue: Promise<unknown> = Promise.resolve();
let missingLogged = false;

const disabled = () => /^(0|off|false|no)$/i.test(process.env.SWIFTLIST_BROWSER ?? "");

/** A Chromium to drive: SWIFTLIST_CHROMIUM, Playwright's own download, or one the system has. */
async function findChromium(): Promise<{ path?: string; channel?: string } | null> {
  const explicit = process.env.SWIFTLIST_CHROMIUM?.trim();
  if (explicit) return fs.existsSync(explicit) ? { path: explicit } : null;
  const { chromium } = await import("playwright-core");
  try {
    const own = chromium.executablePath();
    if (own && fs.existsSync(own)) return { path: own };
  } catch {
    /* not downloaded */
  }
  const candidates =
    process.platform === "win32"
      ? [
          `${process.env["PROGRAMFILES"]}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env["PROGRAMFILES(X86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env["PROGRAMFILES(X86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
        : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];
  const found = candidates.find((p) => p && !p.includes("undefined") && fs.existsSync(p));
  return found ? { path: found } : null;
}

async function getBrowser(): Promise<Browser | null> {
  if (disabled()) return null;
  browserPromise ??= (async () => {
    try {
      const exe = await findChromium();
      if (!exe) {
        if (!missingLogged) {
          missingLogged = true;
          console.warn("[swiftlist] no Chromium found, so stores that block Swiftlist can't be read. See docs/UBUNTU.md.");
        }
        return null;
      }
      const { chromium } = await import("playwright-core");
      const browser = await chromium.launch({
        executablePath: exe.path,
        headless: true,
        // Every connection goes through the guard proxy, which refuses home-network and server
        // addresses at connect time. Playwright also stops Chromium skipping the proxy for localhost.
        proxy: { server: await guardProxyUrl() },
        args: [
          "--headless=new", "--disable-blink-features=AutomationControlled", "--no-first-run", "--disable-dev-shm-usage",
          // WebRTC and QUIC use UDP, which the proxy can't see, so keep them off.
          "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp",
          "--disable-quic",
        ],
      });
      browser.on("disconnected", () => (browserPromise = null));
      return browser;
    } catch (err) {
      console.warn(`[swiftlist] couldn't start Chromium: ${(err as Error).message.split("\n")[0]}`);
      return null;
    }
  })();
  const b = await browserPromise;
  if (!b) browserPromise = null;
  return b;
}

function scheduleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const b = await browserPromise;
    browserPromise = null;
    await b?.close().catch(() => {});
  }, IDLE_MS);
  idleTimer.unref();
}

const hostOk = new Map<string, boolean>();
/** Same rule as safeFetch: never let the browser reach the home network or the server itself. */
async function isPublicHost(host: string): Promise<boolean> {
  const h = host.replace(/^\[|\]$/g, "");
  if (net.isIP(h)) return !isPrivateAddress(h);
  if (/^localhost$|\.local$|\.internal$|\.lan$|\.home$/i.test(h)) return false;
  const known = hostOk.get(h);
  if (known !== undefined) return known;
  let ok = false;
  try {
    const addrs = await dns.lookup(h, { all: true });
    ok = addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address));
  } catch {
    ok = false;
  }
  if (hostOk.size > 500) hostOk.clear();
  hostOk.set(h, ok);
  return ok;
}

export type BrowserPage = { url: string; html: string; productJson: unknown };

/**
 * Opens `url` in the hidden browser and returns its HTML once product details show up.
 * When `jsonPath` is given (Shopify's /products/<handle>.js), it's fetched from inside the
 * page too, with the cookies the store just handed the browser.
 */
export async function browserFetch(url: string, jsonPath?: string | null): Promise<BrowserPage | null> {
  // One page at a time, and a short line: when it's long, skip the browser rather than queue for ages.
  if (pending >= MAX_PENDING) return null;
  pending++;
  const run = queue.then(() => openPage(url, jsonPath)).finally(() => pending--);
  queue = run.catch(() => {});
  return run;
}
const MAX_PENDING = 8;
let pending = 0;

async function openPage(url: string, jsonPath?: string | null): Promise<BrowserPage | null> {
  const u = new URL(url);
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !(await isPublicHost(u.hostname))) return null;
  const browser = await getBrowser();
  if (!browser) return null;
  let context: BrowserContext | null = null;
  try {
    context = await browser.newContext({
      userAgent: UA,
      locale: "en-US",
      viewport: { width: 1366, height: 900 },
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    await context.route("**/*", async (route) => {
      const req = route.request();
      const type = req.resourceType();
      if (type === "image" || type === "media" || type === "font") return route.abort();
      let host: string;
      try {
        const ru = new URL(req.url());
        if (ru.protocol === "data:" || ru.protocol === "blob:") return route.continue();
        if (ru.protocol !== "http:" && ru.protocol !== "https:") return route.abort();
        host = ru.hostname;
      } catch {
        return route.abort();
      }
      return (await isPublicHost(host)) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    // Bot checks usually run a script and then reload into the real page.
    await page
      .waitForFunction(
        () =>
          !!document.querySelector(
            'meta[property="og:title"], meta[property="og:price:amount"], script[type="application/ld+json"], [itemprop="price"]',
          ),
        undefined,
        { timeout: 12_000, polling: 300 },
      )
      .catch(() => {});
    // Many stores fill the price in a moment after the rest of the page.
    await page
      .waitForFunction(
        () =>
          !!document.querySelector('meta[property$="price:amount"], [itemprop="price"]') ||
          [...document.querySelectorAll('script[type="application/ld+json"]')].some((s) => /"(price|lowPrice)"\s*:/.test(s.textContent ?? "")) ||
          [...document.querySelectorAll('script[type="application/json"]')].some((s) => /"(price|real_price)"\s*:/.test(s.textContent ?? "")) ||
          [...document.querySelectorAll('[class*="price" i], [data-testid*="price" i]')].some((e) => /[$€£¥₹]\s*\d|\d\s*(€|kr|zł)/.test(e.textContent ?? "")),
        undefined,
        { timeout: 5_000, polling: 300 },
      )
      .catch(() => {});
    let productJson: unknown = null;
    if (jsonPath) {
      productJson = await page
        .evaluate(async (p) => {
          const r = await fetch(p, { headers: { Accept: "application/json" }, credentials: "same-origin" });
          return r.ok ? r.json() : null;
        }, jsonPath)
        .catch(() => null);
    }
    const html = (await page.content()).slice(0, 4_000_000);
    return { url: page.url(), html, productJson };
  } catch (err) {
    console.warn(`[swiftlist] browser couldn't open ${u.hostname}: ${(err as Error).message.split("\n")[0]}`);
    return null;
  } finally {
    await context?.close().catch(() => {});
    scheduleClose();
  }
}

/** For the admin page: is the browser fallback ready? */
export async function browserStatus(): Promise<"off" | "ready" | "missing"> {
  if (disabled()) return "off";
  return (await findChromium()) ? "ready" : "missing";
}
