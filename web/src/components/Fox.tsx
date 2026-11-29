import { motion } from "framer-motion";
import { useId } from "react";

/** The Swiftlist fox. `perk` makes the ears twitch (used while a link is loading). */
export function Fox({ size = 40, perk = false, className = "" }: { size?: number; perk?: boolean; className?: string }) {
  const id = useId().replace(/:/g, "");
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
      <motion.path d="M8 6 L24 20 L14 30 Z" fill={`url(#fox-${id})`} style={{ originX: "24px", originY: "20px" }} animate={ear} />
      <motion.path d="M56 6 L40 20 L50 30 Z" fill={`url(#fox-${id})`} style={{ originX: "40px", originY: "20px" }}
        animate={perk ? { ...ear, rotate: [0, 10, -4, 6, 0] } : { rotate: 0 }} />
      <path d="M12 26 L24 18 H40 L52 26 L54 32 C54 45 44 58 32 58 S10 45 10 32 Z" fill={`url(#fox-${id})`} />
      <path d="M14 34c6 0 12 4 18 12 6-8 12-12 18-12-2 12-9 20-18 20s-16-8-18-20z" fill="var(--bg, #fff8f5)" />
      <path d="M12.5 9.5 L22 18 L16 24 Z" fill="#fff8f5" opacity=".55" />
      <path d="M51.5 9.5 L42 18 L48 24 Z" fill="#fff8f5" opacity=".55" />
      <motion.g animate={{ scaleY: [1, 1, 0.1, 1] }} transition={{ duration: 4, times: [0, 0.92, 0.96, 1], repeat: Infinity }}
        style={{ originY: "31px" }}>
        <circle cx="23" cy="31" r="3" fill="#1f1720" />
        <circle cx="41" cy="31" r="3" fill="#1f1720" />
      </motion.g>
      <path d="M29 44h6l-3 3z" fill="#1f1720" />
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
