import { motion } from "framer-motion";
import { useId } from "react";

const CREAM = "#fff8f5";
const INK = "#1f1720";

/** The Swiftlist fox. `perk` makes the ears twitch (used while a link is loading). */
export function Fox({ size = 40, perk = false, className = "" }: { size?: number; perk?: boolean; className?: string }) {
  const id = useId().replace(/:/g, "");
  const fill = `url(#fox-${id})`;
  const ear = perk
    ? { rotate: [0, -10, 4, -6, 0], transition: { duration: 1.1, repeat: Infinity, repeatDelay: 0.4 } }
    : { rotate: 0 };
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`fox-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f472b6" />
          <stop offset="1" stopColor="#f97316" />
        </linearGradient>
      </defs>
      {/* Ears, with a soft inner ear */}
      <motion.g style={{ originX: "22px", originY: "22px" }} animate={ear}>
        <path d="M9 5 L27 17 L13 29 Z" fill={fill} stroke={fill} strokeWidth="3" strokeLinejoin="round" />
        <path d="M13 10 L23 17 L15 24 Z" fill={CREAM} opacity=".6" />
      </motion.g>
      <motion.g style={{ originX: "42px", originY: "22px" }}
        animate={perk ? { ...ear, rotate: [0, 10, -4, 6, 0] } : { rotate: 0 }}>
        <path d="M55 5 L37 17 L51 29 Z" fill={fill} stroke={fill} strokeWidth="3" strokeLinejoin="round" />
        <path d="M51 10 L41 17 L49 24 Z" fill={CREAM} opacity=".6" />
      </motion.g>
      {/* Head: fluffy cheeks tapering to a pointed chin */}
      <path d="M32 15 C40 15 46 18 51 23 L58 35 C50 38 42 46 32 59 C22 46 14 38 6 35 L13 23 C18 18 24 15 32 15 Z"
        fill={fill} stroke={fill} strokeWidth="2" strokeLinejoin="round" />
      {/* White muzzle (fixed cream so it never turns dark in dark mode) */}
      <path d="M9.5 35 C15 34 21 36 27 41 Q32 44 37 41 C43 36 49 34 54.5 35 C47.5 38.5 40.5 45 32 55.5 C23.5 45 16.5 38.5 9.5 35 Z"
        fill={CREAM} />
      <motion.g animate={{ scaleY: [1, 1, 0.1, 1] }} transition={{ duration: 4, times: [0, 0.92, 0.96, 1], repeat: Infinity }}
        style={{ originY: "30px" }}>
        <ellipse cx="23" cy="30" rx="2.8" ry="3.3" fill={INK} />
        <ellipse cx="41" cy="30" rx="2.8" ry="3.3" fill={INK} />
        <circle cx="24" cy="28.8" r="1" fill="#fff" />
        <circle cx="42" cy="28.8" r="1" fill="#fff" />
      </motion.g>
      {/* Nose and a small, gentle mouth */}
      <path d="M28.6 43.2 Q32 41.8 35.4 43.2 Q34.4 46 32 46.8 Q29.6 46 28.6 43.2 Z" fill={INK} />
      <path d="M32 46.8 V48.6 M29.4 49.6 Q30.8 51 32 48.6 Q33.2 51 34.6 49.6" fill="none" stroke={INK} strokeWidth="1.2"
        strokeLinecap="round" strokeLinejoin="round" />
      {/* Whiskers */}
      <g stroke={INK} strokeWidth="0.9" strokeLinecap="round" opacity=".5">
        <path d="M26.5 45 L17 42.5" />
        <path d="M26.5 47 L19 47.5" />
        <path d="M37.5 45 L47 42.5" />
        <path d="M37.5 47 L45 47.5" />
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
