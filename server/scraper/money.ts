/** Reading amounts and currencies out of text. */

const SYMBOLS: [RegExp, string][] = [
  [/C\$|CA\$/, "CAD"], [/NZ\$/, "NZD"], [/HK\$/, "HKD"], [/MX\$/, "MXN"], [/NT\$/, "TWD"], [/R\$/, "BRL"],
  [/A\$|AU\$/, "AUD"], [/US\$/, "USD"], [/S\$/, "SGD"], [/\$/, "USD"],
  [/€/, "EUR"], [/£/, "GBP"], [/¥|￥/, "JPY"], [/₹/, "INR"], [/₩/, "KRW"], [/zł/i, "PLN"], [/₪/, "ILS"], [/₺/, "TRY"],
];

const CODES = "USD|EUR|GBP|CAD|AUD|NZD|JPY|INR|KRW|BRL|CHF|SEK|NOK|DKK|MXN|PLN|SGD|HKD|ZAR|CZK|HUF|ILS|AED|THB|TWD";

/** Parses "1,299.99", "1.299,99 €", "$12", 49.5 into integer cents. */
export function parsePrice(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) : null;
  if (typeof input !== "string") return null;
  const m = input.replace(/\s/g, "").replace(/(\d)['’](?=\d{3})/g, "$1").match(/\d[\d.,]*/);
  if (!m) return null;
  let s = m[0].replace(/[.,]$/, "");
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? "." : ",";
    const thou = dec === "." ? "," : ".";
    s = s.split(thou).join("").replace(dec, ".");
  } else if (lastComma !== -1) {
    const tail = s.length - lastComma - 1;
    s = tail === 3 || s.split(",").length > 2 ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (s.split(".").length > 2) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

const CODE_RE = new RegExp(`\\b(${CODES})\\b`, "i");

export function currencyFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const code = text.match(CODE_RE);
  if (code) return code[1].toUpperCase();
  for (const [re, cur] of SYMBOLS) if (re.test(text)) return cur;
  return null;
}

const DOLLAR_HOSTS: [RegExp, string][] = [
  [/\.ca$/, "CAD"], [/\.au$/, "AUD"], [/\.nz$/, "NZD"], [/\.sg$/, "SGD"], [/\.hk$/, "HKD"], [/\.mx$/, "MXN"],
];

/** Like currencyFromText, but a bare "$" on a Canadian, Australian... site means that country's dollar. */
export function currencyOnSite(text: string | null | undefined, host: string): string | null {
  const cur = currencyFromText(text);
  if (cur !== "USD" || /US\$|\bUSD\b/i.test(text!)) return cur;
  return DOLLAR_HOSTS.find(([re]) => re.test(host))?.[1] ?? cur;
}

export type Money = { cents: number; text: string; index: number; end: number };

const MARK = `(?:US|CA|AU|NZ|HK|MX|NT|C|A|S|R)?\\$|[€£¥￥₹₩₪₺]|zł|\\bkr\\.?|\\bRs\\.?|\\b(?:${CODES})\\b`;
const NUM = "\\d{1,3}(?:[ \\u00a0\\u202f.,'’]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d+(?:[.,]\\d{1,2})?(?!\\d)";
const MONEY_RE = new RegExp(`(?:${MARK})\\s*(?:${NUM})|(?:${NUM})\\s*(?:${MARK})`, "gi");

/** Every amount in the text that has a currency next to it. A bare number ("1 minute", "18-Pack") is never money. */
export function findMoney(text: string): Money[] {
  const out: Money[] = [];
  for (const m of text.matchAll(MONEY_RE)) {
    // On screen, three digits after a lone separator are always thousands ("1.299 €").
    const cents = parsePrice(m[0].replace(new RegExp(MARK, "gi"), "").replace(/^(\D*\d{1,3})\.(\d{3})\D*$/, "$1$2"));
    if (cents) out.push({ cents, text: m[0], index: m.index, end: m.index + m[0].length });
  }
  return out;
}
