import http from "node:http";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardProxyUrl } from "../server/scraper/guardProxy";
import { isPrivateAddress, safeFetch } from "../server/scraper/safeFetch";

describe("isPrivateAddress: addresses hidden in IPv6", () => {
  it.each([
    "::ffff:7f00:1", "[::ffff:7f00:1]", "::ffff:127.0.0.1", "::ffff:c0a8:101", "::ffff:a9fe:a9fe", // mapped
    "::7f00:1", "::127.0.0.1", // IPv4-compatible
    "::ffff:0:7f00:1", // IPv4-translated
    "64:ff9b::7f00:1", "64:ff9b::192.168.1.1", "64:ff9b:1::1", // NAT64
    "2002:7f00:1::1", "2002:c0a8:101::", // 6to4
    "2001:0:4136:e378:8000:63bf:3fff:fdd2", // Teredo
    "2001:db8::1", "fe80::1%eth0", "fec0::1", "100::1", "::", "::1", "0:0:0:0:0:0:0:1",
    "192.0.0.8", "192.0.2.1", "198.51.100.7", "203.0.113.9", "192.88.99.1", "not-an-ip",
  ])("blocks %s", (ip) => expect(isPrivateAddress(ip)).toBe(true));

  it.each(["::ffff:808:808", "64:ff9b::808:808", "2002:808:808::1", "2a00:1450:4001::200e", "192.0.32.10"])(
    "allows %s",
    (ip) => expect(isPrivateAddress(ip)).toBe(false),
  );
});

describe("safeFetch refuses private targets", () => {
  it.each([
    "http://[::ffff:7f00:1]:9/", "http://[::ffff:127.0.0.1]/", "http://0x7f.1/", "http://2130706433/",
    "http://127.1/", "http://[64:ff9b::7f00:1]/",
  ])("%s", async (url) => {
    await expect(safeFetch(url, { timeoutMs: 2000 })).rejects.toThrow(/isn't allowed/);
  });

  it.each(["http://example.com:22/", "https://example.com:25/", "http://8.8.8.8:6379/"])("refuses non-web port %s", async (url) => {
    await expect(safeFetch(url, { timeoutMs: 2000 })).rejects.toThrow(/isn't allowed/);
  });

  it("refuses names that resolve to loopback", async () => {
    await expect(safeFetch("http://localhost:9/", { timeoutMs: 2000 })).rejects.toThrow(/isn't allowed/);
  });
});

describe("guard proxy for the hidden browser", () => {
  let target: http.Server;
  let targetPort = 0;
  let proxy: URL;

  beforeAll(async () => {
    target = http.createServer((_req, res) => res.end("secret router page"));
    await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
    targetPort = (target.address() as net.AddressInfo).port;
    proxy = new URL(await guardProxyUrl());
  });
  afterAll(() => target.close());

  const connect = (authority: string) =>
    new Promise<string>((resolve, reject) => {
      const sock = net.connect(Number(proxy.port), proxy.hostname, () => {
        sock.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
      });
      let data = "";
      sock.on("data", (c) => {
        data += c.toString();
        if (data.includes("\r\n")) {
          sock.destroy();
          resolve(data.split("\r\n")[0]);
        }
      });
      sock.on("error", reject);
    });

  it.each(["127.0.0.1", "localhost", "[::1]", "[::ffff:7f00:1]"])("won't tunnel to %s", async (host) => {
    expect(await connect(`${host}:${targetPort}`)).toMatch(/ 40[23] | 502 /);
  });

  it.each(["127.0.0.1:443", "localhost:443", "8.8.8.8:22"])("won't tunnel to %s (private or not a web port)", async (authority) => {
    expect(await connect(authority)).toMatch(/ 403 | 502 /);
  });

  it("won't forward plain HTTP to the server itself", async () => {
    const status = await new Promise<number>((resolve, reject) => {
      http
        .get({ host: proxy.hostname, port: proxy.port, path: `http://127.0.0.1:${targetPort}/` }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        })
        .on("error", reject);
    });
    expect(status).toBe(403);
  });
});
