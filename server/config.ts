import fs from "node:fs";
import path from "node:path";

if (fs.existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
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
