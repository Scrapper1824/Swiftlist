import { motion } from "framer-motion";
import { useId } from "react";

const CREAM = "#fff8f5";
const INK = "#1f1720";
const LINE = "#3b1d2e";

const HEAD = "M32 14 C41 14 48 18 51 24 C54 29 56 33 57 36 C50 40 42 47 32 58 C22 47 14 40 7 36 C8 33 10 29 13 24 C16 18 23 14 32 14 Z";
const CHEEKS =
  "M9.5 34.5 C14 34 19 35.5 23 38.5 Q27 40.6 28.8 36.8 Q32 34.6 35.2 36.8 Q37 40.6 41 38.5 C45 35.5 50 34 54.5 34.5 L60 36.6 L54.6 38.2 L58.6 41.6 L52.2 41.8 L53.4 45 C46 47 39 51.5 32 57.8 C25 51.5 18 47 10.6 45 L11.8 41.8 L5.4 41.6 L9.4 38.2 L4 36.6 Z";
const EARS = [
  { outer: "M10 4 L27 16 L13 28 Z", inner: "M13.5 9.5 L22.5 16.5 L19.5 17.3 L21 20 L17.4 19.8 L17.6 23 L15.2 21.6 Z", origin: 0.65, dir: -1 },
  { outer: "M54 4 L37 16 L51 28 Z", inner: "M50.5 9.5 L41.5 16.5 L44.5 17.3 L43 20 L46.6 19.8 L46.4 23 L48.8 21.6 Z", origin: 0.35, dir: 1 },
];
const EYES = [
  {
    shape: "M17.2 28.2 Q19.8 25 23 25.2 Q26.6 25.6 27.4 29.6 Q25 31.4 22.2 31.6 Q19 31.4 17.2 28.2 Z",
    lid: "M16.8 28 Q19.8 24.6 23 24.8 Q26.6 25.2 27.6 29.4",
    cx: 22.4,
  },
  {
    shape: "M46.8 28.2 Q44.2 25 41 25.2 Q37.4 25.6 36.6 29.6 Q39 31.4 41.8 31.6 Q45 31.4 46.8 28.2 Z",
    lid: "M47.2 28 Q44.2 24.6 41 24.8 Q37.4 25.2 36.4 29.4",
    cx: 41.6,
  },
];

// Framer Motion animates SVG with transform-box: fill-box, so transform origins are
// fractions of each group's own box, not viewBox coordinates. The eyes close around
// their own centre and each ear pivots near its base.

/** The Swiftlist fox. `perk` makes the ears twitch (used while a link is loading). */
export function Fox({ size = 40, perk = false, className = "" }: { size?: number; perk?: boolean; className?: string }) {
  const id = useId().replace(/:/g, "");
  const fill = `url(#fox-${id})`;
  return (
    <svg width={size} height={size} viewBox="-2 -2 68 68" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`fox-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f472b6" />
          <stop offset="1" stopColor="#f97316" />
        </linearGradient>
        <radialGradient id={`iris-${id}`} cx=".5" cy=".35" r=".7">
          <stop offset="0" stopColor="#fbbf24" />
          <stop offset="1" stopColor="#d97706" />
        </radialGradient>
        {EYES.map((e, i) => (
          <clipPath key={i} id={`eye${i}-${id}`}>
            <path d={e.shape} />
          </clipPath>
        ))}
      </defs>
      {/* Outline around the head and cheek fluff */}
      <g fill={LINE} stroke={LINE} strokeWidth="5" strokeLinejoin="round">
        <path d={HEAD} />
        <path d={CHEEKS} />
      </g>
      {/* Ears, each with its own outline and fluffy inner ear */}
      {EARS.map((e, i) => (
        <motion.g key={i} style={{ originX: e.origin, originY: 0.75 }}
          animate={perk
            ? { rotate: [0, 10 * e.dir, -4 * e.dir, 6 * e.dir, 0], transition: { duration: 1.1, repeat: Infinity, repeatDelay: 0.4 } }
            : { rotate: 0 }}>
          <path d={e.outer} fill={LINE} stroke={LINE} strokeWidth="9" strokeLinejoin="round" />
          <path d={e.outer} fill={fill} stroke={fill} strokeWidth="4" strokeLinejoin="round" />
          <path d={e.inner} fill={CREAM} opacity=".85" />
        </motion.g>
      ))}
      <path d={HEAD} fill={fill} />
      {/* Cream cheek fluff and muzzle (fixed colour so it never turns dark in dark mode) */}
      <path d={CHEEKS} fill={CREAM} stroke={CREAM} strokeWidth="1" strokeLinejoin="round" />
      {/* Eyes: happy upturned shape, amber irises; they blink every few seconds */}
      <motion.g animate={{ scaleY: [1, 1, 0.1, 1] }} transition={{ duration: 4, times: [0, 0.92, 0.96, 1], repeat: Infinity }}
        style={{ originY: 0.5 }}>
        {EYES.map((e, i) => (
          <g key={i}>
            <path d={e.shape} fill="#fff" />
            <g clipPath={`url(#eye${i}-${id})`}>
              <circle cx={e.cx} cy="28.6" r="3.4" fill={`url(#iris-${id})`} />
              <ellipse cx={e.cx} cy="28.7" rx="1.25" ry="2.1" fill={INK} />
              <circle cx={e.cx + 1.1} cy="27.4" r="1" fill="#fff" />
            </g>
            <path d={e.lid} fill="none" stroke={INK} strokeWidth="1.5" strokeLinecap="round" />
          </g>
        ))}
      </motion.g>
      {/* Nose, smiling mouth and whiskers */}
      <path d="M28.8 40.4 Q32 39 35.2 40.4 Q34.6 43.3 32 44.1 Q29.4 43.3 28.8 40.4 Z" fill={INK} />
      <ellipse cx="31" cy="40.6" rx="1.1" ry=".5" fill="#fff" opacity=".6" />
      <path d="M32 44.1 V45.4 M28.4 45 Q30.2 48.6 32 45.4 Q33.8 48.6 35.6 45" fill="none" stroke={INK} strokeWidth="1.1"
        strokeLinecap="round" strokeLinejoin="round" />
      <g fill="none" stroke={INK} strokeWidth="1" strokeLinecap="round" opacity=".45">
        <path d="M26.8 43.2 Q23 42 19.4 42.6" />
        <path d="M27 45.2 Q23.8 45.2 20.8 46.4" />
        <path d="M37.2 43.2 Q41 42 44.6 42.6" />
        <path d="M37 45.2 Q40.2 45.2 43.2 46.4" />
      </g>
    </svg>
  );
}

export function Wordmark({ size = 32 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Fox size={size} />
      <span className="font-display text-xl font-semibold tracking-tight">
        Swift<span className="text-pink">list</span>
      </span>
    </span>
  );
}
