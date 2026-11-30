import fs from "node:fs";
import path from "node:path";

if (fs.existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;
const num = (v: string | undefined, fallback: number) => (v?.trim() && Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : fallback);

export const config = {
  port: Number(env.PORT ?? 3000),
  // Network address to listen on. Empty means every interface (IPv4 and IPv6), so other
  // devices on the network can reach it. Use 127.0.0.1 when a reverse proxy sits in front.
  host: env.HOST?.trim() || undefined,
  publicUrl: (env.PUBLIC_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/$/, ""),
  dataDir: path.resolve(env.DATA_DIR ?? "./data"),
  trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
  isProd: env.NODE_ENV === "production",
  // Limits for a Swiftlist that strangers can sign up to. The admin is never limited.
  limits: {
    listsPerUser: num(env.LIMIT_LISTS_PER_USER, 50),
    itemsPerList: num(env.LIMIT_ITEMS_PER_LIST, 500),
    linkChecksPerDay: num(env.LIMIT_LINK_CHECKS_PER_DAY, 300),
    importsPerDay: num(env.LIMIT_IMPORTS_PER_DAY, 20),
    signupsPerHour: num(env.LIMIT_SIGNUPS_PER_HOUR, 30),
    maxUsers: num(env.LIMIT_USERS, 0),
  },
  // The daily price check: every few minutes, a small batch of items not checked for a day
  // is read again, a few seconds apart. Turn it off with SWIFTLIST_DAILY_PRICE_CHECK=off.
  priceCheck: {
    enabled: !/^(off|0|false|no)$/i.test(env.SWIFTLIST_DAILY_PRICE_CHECK ?? ""),
    everyMs: Math.max(1, num(env.PRICE_CHECK_EVERY_MINUTES, 10)) * 60_000,
    perRound: Math.max(1, num(env.PRICE_CHECK_BATCH, 25)),
    gapMs: num(env.PRICE_CHECK_GAP_SECONDS, 4) * 1000,
  },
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
