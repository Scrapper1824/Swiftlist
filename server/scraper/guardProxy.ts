import http from "node:http";
import net from "node:net";
import { ALLOWED_PORTS, guardedLookup, isPrivateAddress, portOf } from "./safeFetch.js";

/**
 * A tiny forward proxy on 127.0.0.1 that the hidden browser sends all of its traffic through.
 * It resolves every host itself, with the same guarded lookup as safeFetch, at the moment it
 * connects. That closes the gap where a store's DNS answers "public" when Swiftlist checks and
 * "192.168.1.1" a moment later when Chromium connects (DNS rebinding), and it covers requests the
 * page makes on its own, such as WebSockets. HTTPS stays end to end: the proxy only sees host names.
 */

let proxyPromise: Promise<string> | null = null;

const blockedLiteral = (host: string) => {
  const h = host.replace(/^\[|\]$/g, "");
  return net.isIP(h) !== 0 && isPrivateAddress(h);
};

function onConnect(req: http.IncomingMessage, socket: net.Socket, head: Buffer) {
  socket.on("error", () => {});
  const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? "");
  const port = m ? Number(m[2]) : 0;
  if (!m || !ALLOWED_PORTS.has(port) || blockedLiteral(m[1])) {
    return void socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
  }
  const upstream = net.connect({ host: m[1].replace(/^\[|\]$/g, ""), port, lookup: guardedLookup });
  let connected = false;
  upstream.setTimeout(30_000, () => upstream.destroy(new Error("timeout")));
  upstream.once("connect", () => {
    connected = true;
    upstream.setTimeout(0);
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => {
    if (connected) socket.destroy();
    else socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
  });
  socket.on("close", () => upstream.destroy());
}

function onRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  let target: URL;
  try {
    target = new URL(req.url ?? "");
  } catch {
    return void res.writeHead(400).end();
  }
  if (target.protocol !== "http:" || !ALLOWED_PORTS.has(portOf(target)) || blockedLiteral(target.hostname)) {
    return void res.writeHead(403).end();
  }
  const headers = { ...req.headers };
  delete headers["proxy-connection"];
  delete headers["proxy-authorization"];
  const upstream = http.request(target, { method: req.method, headers, lookup: guardedLookup, timeout: 30_000 }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
}

/** Starts the proxy once and returns its address, e.g. "http://127.0.0.1:49152". */
export function guardProxyUrl(): Promise<string> {
  proxyPromise ??= new Promise<string>((resolve, reject) => {
    const server = http.createServer(onRequest);
    server.on("connect", onConnect);
    server.on("clientError", (_err, socket) => socket.destroy());
    server.once("error", (err) => {
      proxyPromise = null;
      reject(err);
    });
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      resolve(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`);
    });
  });
  return proxyPromise;
}
