import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";
import type { LookupFunction } from "node:net";

/** True for loopback, private, link-local, CGNAT, multicast, documentation and other non-public IPv4 ranges. */
function isPrivateIPv4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** Expands any valid IPv6 text (including "::" and a dotted IPv4 tail) into its eight 16-bit groups. */
function ipv6Groups(ip: string): number[] {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const dotted = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const [p0, p1, p2, p3] = dotted.slice(1).map(Number);
    s = s.slice(0, -dotted[0].length) + `${((p0 << 8) | p1).toString(16)}:${((p2 << 8) | p3).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = s.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return groups.map((g) => parseInt(g, 16));
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * True for any address Swiftlist must never connect to: loopback, private, link-local,
 * multicast and other non-public ranges, including IPv4 addresses hidden inside IPv6 ones
 * (::ffff:127.0.0.1, which URLs spell [::ffff:7f00:1], NAT64, 6to4 and Teredo).
 * Only global unicast IPv6 (2000::/3) counts as public. Anything unparseable is refused.
 */
export function isPrivateAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "");
  if (net.isIPv4(bare)) return isPrivateIPv4(bare);
  if (!net.isIPv6(bare)) return true;
  const g = ipv6Groups(bare);
  if (g.length !== 8 || g.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return true;
  const zeros = (from: number, to: number) => g.slice(from, to).every((n) => n === 0);
  // ::, ::1, IPv4-compatible ::a.b.c.d and IPv4-mapped ::ffff:a.b.c.d
  if (zeros(0, 5) && (g[5] === 0 || g[5] === 0xffff)) {
    if (g[5] === 0 && g[6] === 0) return true;
    return isPrivateIPv4(v4From(g[6], g[7]));
  }
  // IPv4-translated ::ffff:0:a.b.c.d
  if (zeros(0, 4) && g[4] === 0xffff && g[5] === 0) return isPrivateIPv4(v4From(g[6], g[7]));
  // NAT64 64:ff9b::a.b.c.d (and the local-use 64:ff9b:1::/48)
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] !== 0 || !zeros(2, 6) || isPrivateIPv4(v4From(g[6], g[7]));
  // 6to4 2002:aabb:ccdd::/48 carries an IPv4 address
  if (g[0] === 0x2002) return isPrivateIPv4(v4From(g[1], g[2]));
  // Teredo and documentation ranges
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true;
  return (g[0] & 0xe000) !== 0x2000;
}

/** DNS lookup that refuses to connect to private addresses (checked at connect time, so no rebinding gap). */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as dns.LookupAddress[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || list.length === 0) {
      return callback(Object.assign(new Error("Blocked address"), { code: "EBLOCKED" }), "", 4);
    }
    if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

/**
 * Ports a store link may use. Anything else (SSH, mail, databases, admin panels on odd ports)
 * is refused, so nobody can use Swiftlist to poke at services on other people's servers.
 */
export const ALLOWED_PORTS = new Set([80, 443, 8080, 8443]);
export const portOf = (u: URL) => Number(u.port || (u.protocol === "https:" ? 443 : 80));

export type FetchResult = { url: string; status: number; contentType: string; body: Buffer };

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export async function safeFetch(
  rawUrl: string,
  opts: { maxBytes?: number; timeoutMs?: number; accept?: string; redirects?: number } = {},
): Promise<FetchResult> {
  const { maxBytes = 3_000_000, timeoutMs = 10_000, accept = "text/html,application/xhtml+xml,*/*;q=0.8" } = opts;
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= (opts.redirects ?? 5); hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https links are supported.");
    if (!ALLOWED_PORTS.has(portOf(url))) throw new Error("That address isn't allowed.");
    if (net.isIP(url.hostname.replace(/^\[|\]$/g, "")) && isPrivateAddress(url.hostname.replace(/^\[|\]$/g, ""))) {
      throw new Error("That address isn't allowed.");
    }
    let res = await request(url, { maxBytes, timeoutMs, accept });
    // Busy or rate-limiting stores often answer fine a moment later.
    if (res.status === 429 || res.status === 503) {
      await new Promise((r) => setTimeout(r, 1200));
      res = await request(url, { maxBytes, timeoutMs, accept });
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      url = new URL(res.location, url);
      continue;
    }
    return { url: url.toString(), status: res.status, contentType: res.contentType, body: res.body };
  }
  throw new Error("Too many redirects.");
}

function request(
  url: URL,
  { maxBytes, timeoutMs, accept }: { maxBytes: number; timeoutMs: number; accept: string },
): Promise<{ status: number; contentType: string; location?: string; body: Buffer }> {
  const lib = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: "GET",
        lookup: guardedLookup,
        timeout: timeoutMs,
        headers: {
          "User-Agent": UA,
          Accept: accept,
          "Accept-Language": "en-US,en;q=0.9",
          "Accept-Encoding": "gzip, deflate, br",
          // Look like a normal browser tab; many store firewalls turn away requests without these.
          ...(accept.startsWith("text/html")
            ? {
                "Sec-Ch-Ua": '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
                "Sec-Ch-Ua-Mobile": "?0",
                "Sec-Ch-Ua-Platform": '"Windows"',
                "Sec-Fetch-Dest": "document",
                "Sec-Fetch-Mode": "navigate",
                "Sec-Fetch-Site": "none",
                "Sec-Fetch-User": "?1",
                "Upgrade-Insecure-Requests": "1",
              }
            : {}),
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers["content-type"] ?? "");
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, contentType, location: res.headers.location, body: Buffer.alloc(0) });
        }
        const enc = String(res.headers["content-encoding"] ?? "");
        const stream =
          enc === "gzip" ? res.pipe(zlib.createGunzip()) :
          enc === "deflate" ? res.pipe(zlib.createInflate()) :
          enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy();
            // Keep what we have: product metadata lives in <head>.
            resolve({ status, contentType, body: Buffer.concat(chunks) });
          } else chunks.push(c);
        });
        stream.on("end", () => resolve({ status, contentType, body: Buffer.concat(chunks) }));
        stream.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("The store took too long to respond.")));
    req.on("error", (e: NodeJS.ErrnoException) =>
      reject(e.code === "EBLOCKED" ? new Error("That address isn't allowed.") : e),
    );
    req.end();
  });
}
