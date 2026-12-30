import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import { cleanupExpired, csrfGuard, loadUser, rateLimit, requireUser } from "./auth.js";
import { config, imagesDir } from "./config.js";
import { migrate } from "./db.js";
import { accountRouter } from "./routes/account.js";
import { adminRouter } from "./routes/admin.js";
import { authRouter } from "./routes/auth.js";
import { listsRouter, retryFailedItems, startDailyPriceCheck } from "./routes/lists.js";
import { sharedRouter } from "./routes/shared.js";
import { getVersion } from "./updater.js";

migrate();
cleanupExpired();
setInterval(cleanupExpired, 6 * 3600_000).unref();

const app = express();
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", 1);

// Serve the built web app in production. Its one inline script (the theme picker that runs
// before first paint) is allowed by hash, so the policy below can forbid every other inline script.
const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web");
const indexHtml = path.join(webDir, "index.html");
const hasWeb = fs.existsSync(indexHtml);
const inlineScriptHashes = hasWeb
  ? [...fs.readFileSync(indexHtml, "utf8").matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
      // Browsers hash the script with line endings normalised to \n; a Windows checkout has \r\n.
      .map((m) => `'sha256-${crypto.createHash("sha256").update(m[1].replace(/\r\n?/g, "\n")).digest("base64")}'`)
  : [];

const csp = [
  "default-src 'self'",
  `script-src 'self' ${inlineScriptHashes.join(" ")}`.trim(),
  // Motion and toast libraries set inline styles.
  "style-src 'self' 'unsafe-inline'",
  // Product pictures are stored locally, but ones that couldn't be downloaded still load from the store.
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Behind a reverse proxy without TRUST_PROXY=1, every visitor looks like 127.0.0.1, so the
// per-address limits would lump everyone together. Say so once.
let proxyWarned = false;
app.use((req, _res, next) => {
  if (!proxyWarned && !config.trustProxy && req.headers["x-forwarded-for"] && /^(::ffff:)?127\.|^::1$/.test(req.socket.remoteAddress ?? "")) {
    proxyWarned = true;
    console.warn("[swiftlist] Requests come through a reverse proxy, but TRUST_PROXY isn't set. Set TRUST_PROXY=1 in .env so limits apply per visitor.");
  }
  next();
});

app.use((req, res, next) => {
  res.setHeader("Content-Security-Policy", csp);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()");
  // Only over HTTPS: a browser that saw this over plain HTTP on the home network would ignore it anyway.
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=15552000");
  next();
});

app.use("/images", express.static(imagesDir, { maxAge: "365d", immutable: true, fallthrough: false }));

// Private data: never let a browser or proxy cache API answers.
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
// A generous ceiling per address on every API call, so one client can't hog the server.
app.use("/api", rateLimit(600, 60_000));
app.use("/api", cookieParser(), loadUser, csrfGuard);
// Saved Amazon list pages can be a few megabytes. Only signed-in users get the big limit, so a
// stranger can't make the server parse 16 MB requests; every other route keeps the small one.
app.use("/api/lists/:id/import/amazon/preview", requireUser, express.json({ limit: "16mb" }));
app.use("/api", express.json({ limit: "100kb" }));
app.get("/api/health", async (_req, res) => void res.json({ ok: true, version: (await getVersion()).sha }));
app.use("/api", authRouter);
app.use("/api", accountRouter);
app.use("/api", sharedRouter);
app.use("/api", adminRouter);
app.use("/api", listsRouter);
app.use("/api", (_req, res) => void res.status(404).json({ error: "Not found." }));

if (hasWeb) {
  app.use(express.static(webDir, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/|images\/).*/, (_req, res) => res.sendFile(indexHtml));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    return void res.status(400).json({ error: err.issues[0]?.message ?? "Check the form and try again." });
  }
  if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
    return void res.status(400).json({ error: "Bad request." });
  }
  if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.too.large") {
    return void res.status(413).json({ error: "That's too big to upload." });
  }
  console.error(err);
  res.status(500).json({ error: "Something went wrong on our side." });
});

const server = config.host ? app.listen(config.port, config.host) : app.listen(config.port);
server.on("listening", () => {
  const where = config.host ? `${config.host}:${config.port}` : `port ${config.port}`;
  console.log(`🦊 Swiftlist is running on ${config.publicUrl} (${where})`);
  // Items that couldn't be read before (often fixed by an update) get one more try after each start.
  setTimeout(() => void retryFailedItems().catch((e) => console.warn("[swiftlist] retry failed items:", e)), 20_000).unref();
  // Every price (and sale price) is read again now, then again whenever it is a day old.
  startDailyPriceCheck();
});
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") console.error(`Port ${config.port} is already in use. Set PORT in .env to another port.`);
  else if (err.code === "EACCES") console.error(`Not allowed to use port ${config.port}. Ports below 1024 need a reverse proxy; use 3000 instead.`);
  else console.error(err);
  process.exit(1);
});
