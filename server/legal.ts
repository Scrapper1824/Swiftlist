import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";

/**
 * Date of the current Terms and Privacy Policy (web/src/pages/Legal.tsx). Change it when their
 * meaning changes: everyone who agreed to an older version is then asked to agree again.
 */
export const LEGAL_VERSION = "2026-12-30";

/** Who runs this Swiftlist. The admin fills these in on the Admin page, and the legal pages show them to everyone. */
export const LEGAL_FIELDS = ["operatorName", "contactEmail", "location", "postalAddress", "phone"] as const;
export type LegalDetails = Record<(typeof LEGAL_FIELDS)[number], string>;

export function legalDetails(): LegalDetails {
  return Object.fromEntries(LEGAL_FIELDS.map((f) => [f, getSetting(`legal.${f}`) ?? ""])) as LegalDetails;
}

export function saveLegalDetails(d: LegalDetails) {
  db.transaction(() => {
    for (const f of LEGAL_FIELDS) setSetting(`legal.${f}`, d[f]);
  })();
}

/** What the public legal pages need to describe this particular server truthfully. */
export const publicLegalInfo = () => ({ version: LEGAL_VERSION, sendsEmail: config.smtp !== null, ...legalDetails() });

export function acceptTerms(userId: string) {
  db.prepare("INSERT OR IGNORE INTO terms_acceptances (user_id, version, accepted_at) VALUES (?, ?, ?)")
    .run(userId, LEGAL_VERSION, Date.now());
}

export const hasAcceptedTerms = (userId: string) =>
  db.prepare("SELECT 1 FROM terms_acceptances WHERE user_id = ? AND version = ?").get(userId, LEGAL_VERSION) !== undefined;
