import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import { cleanupExpired, csrfGuard, loadUser } from "./auth.js";
import { config, imagesDir } from "./config.js";
import { migrate } from "./db.js";
import { adminRouter } from "./routes/admin.js";
import { authRouter } from "./routes/auth.js";
import { listsRouter, retryFailedItems } from "./routes/lists.js";
import { sharedRouter } from "./routes/shared.js";
import { getVersion } from "./updater.js";

migrate();
cleanupExpired();
setInterval(cleanupExpired, 6 * 3600_000).unref();

const app = express();
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

app.use("/images", express.static(imagesDir, { maxAge: "365d", immutable: true, fallthrough: false }));

// Saved Amazon list pages can be a few megabytes; every other route keeps the small limit.
app.use("/api/lists/:id/import/amazon/preview", express.json({ limit: "16mb" }));
app.use("/api", express.json({ limit: "100kb" }), cookieParser(), loadUser, csrfGuard);
app.get("/api/health", async (_req, res) => void res.json({ ok: true, version: (await getVersion()).sha }));
app.use("/api", authRouter);
app.use("/api", sharedRouter);
app.use("/api", adminRouter);
app.use("/api", listsRouter);
app.use("/api", (_req, res) => void res.status(404).json({ error: "Not found." }));

// Serve the built web app in production.
const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web");
if (fs.existsSync(path.join(webDir, "index.html"))) {
  app.use(express.static(webDir, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/|images\/).*/, (_req, res) => res.sendFile(path.join(webDir, "index.html")));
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
});
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") console.error(`Port ${config.port} is already in use. Set PORT in .env to another port.`);
  else if (err.code === "EACCES") console.error(`Not allowed to use port ${config.port}. Ports below 1024 need a reverse proxy; use 3000 instead.`);
  else console.error(err);
  process.exit(1);
});
