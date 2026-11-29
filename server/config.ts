import fs from "node:fs";
import path from "node:path";

if (fs.existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  // Network address to listen on. Empty means every interface (IPv4 and IPv6), so other
  // devices on the network can reach it. Use 127.0.0.1 when a reverse proxy sits in front.
  host: env.HOST?.trim() || undefined,
  publicUrl: (env.PUBLIC_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/$/, ""),
  dataDir: path.resolve(env.DATA_DIR ?? "./data"),
  trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
  isProd: env.NODE_ENV === "production",
  smtp: env.SMTP_HOST
    ? {
        host: env.SMTP_HOST,
        port: Number(env.SMTP_PORT ?? 587),
        user: env.SMTP_USER ?? "",
        pass: env.SMTP_PASS ?? "",
        from: env.SMTP_FROM ?? "Swiftlist <no-reply@localhost>",
      }
    : null,
};

export const imagesDir = path.join(config.dataDir, "images");
fs.mkdirSync(imagesDir, { recursive: true });
