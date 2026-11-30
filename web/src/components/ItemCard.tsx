import { motion } from "framer-motion";
import { AlertCircle, Check, ExternalLink, Gift, PawPrint, Pencil, RefreshCw, TrendingDown } from "lucide-react";
import type { Claim, Item } from "../lib/api";
import { formatPrice, hostOf, PRIORITIES } from "../lib/format";
import { Fox } from "./Fox";
import { Pill } from "./ui";

type Props = {
  item: Item;
  isNew?: boolean;
  onEdit?: () => void;
  /** Owner only: fetch the store's details again. */
  onRetry?: () => void;
  // Shared view
  claims?: Claim[];
  meId?: string | null;
  canClaim?: boolean;
  onClaim?: () => void;
  onUnclaim?: () => void;
};

export function ItemCard({ item, isNew, onEdit, onRetry, claims, meId, canClaim, onClaim, onUnclaim }: Props) {
  const price = formatPrice(item.priceCents, item.currency);
  const was = formatPrice(item.originalPriceCents, item.currency);
  const off = item.originalPriceCents && item.priceCents != null
    ? Math.round((1 - item.priceCents / item.originalPriceCents) * 100) : 0;
  const pending = item.fetchStatus === "pending";
  const pr = PRIORITIES[item.priority as 1 | 2 | 3] ?? PRIORITIES[2];
  const claimed = claims?.reduce((n, c) => n + c.quantity, 0) ?? 0;
  const mine = claims?.find((c) => c.userId === meId);
  const fullyClaimed = claims !== undefined && claimed >= item.quantity;
  const others = claims?.filter((c) => c.userId !== meId).map((c) => c.name) ?? [];

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
      transition={{ type: "spring", stiffness: 380, damping: 32 }}
      className={`group relative flex flex-col overflow-hidden rounded-3xl border bg-surface shadow-card transition-shadow hover:shadow-lift ${
        isNew ? "border-pink/60 ring-4 ring-pink/15" : "border-line/70"
      } ${fullyClaimed && !mine ? "opacity-70" : ""}`}
    >
      <div className="relative aspect-[16/11] overflow-hidden bg-white sm:aspect-[4/3]">
        {pending ? (
          <div className="skeleton grid size-full place-items-center">
            <div className="flex flex-col items-center gap-2 text-sm text-pink-strong">
              <Fox size={52} perk />
              <span>Sniffing out the details…</span>
            </div>
          </div>
        ) : item.imageUrl ? (
          <img src={item.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"
            className="size-full object-contain p-4 transition-transform duration-500 group-hover:scale-[1.04]" />
        ) : (
          <div className="grid size-full place-items-center bg-gradient-to-br from-pink-soft to-fox-soft">
            <Gift className="size-12 text-pink/60" />
          </div>
        )}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {isNew && <Pill className="bg-pink text-white shadow">New</Pill>}
          {item.priority !== 2 && <Pill className={`${pr.className} shadow-sm`}>{pr.label}</Pill>}
          {item.quantity > 1 && <Pill className="bg-surface/90 text-ink shadow-sm">×{item.quantity}</Pill>}
        </div>
        {fullyClaimed && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-fox/95 py-1.5 text-sm font-medium text-white">
            <PawPrint className="size-4" /> {mine ? "You're getting this" : `Taken${others.length ? ` by ${others.join(", ")}` : ""}`}
          </div>
        )}
        {onEdit && (
          <button onClick={onEdit} aria-label="Edit item"
            className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-surface/90 text-ink opacity-100 shadow-sm backdrop-blur transition hover:bg-surface sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100">
            <Pencil className="size-4" />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted">
          <span className="truncate">{item.storeName ?? hostOf(item.url) ?? "Added by hand"}</span>
          {item.fetchStatus === "failed" && (onRetry ? (
            <button onClick={onRetry} title="The store didn't share its details last time. Tap to try again."
              className="inline-flex items-center gap-1 rounded-full normal-case tracking-normal text-fox transition hover:brightness-110">
              <RefreshCw className="size-3.5" /> try again
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 normal-case tracking-normal text-fox" title="The store didn't share its details. You can fill them in by hand.">
              <AlertCircle className="size-3.5" /> add details
            </span>
          ))}
        </div>
        {pending ? (
          <div className="space-y-2"><div className="skeleton h-4 w-4/5 rounded" /><div className="skeleton h-4 w-2/5 rounded" /></div>
        ) : (
          <h3 className="line-clamp-2 font-medium leading-snug" title={item.title}>{item.title || "Untitled item"}</h3>
        )}
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          {price && <span className="font-display text-xl font-semibold text-ink">{price}</span>}
          {was && (
            <>
              <s className="text-[15px] text-muted decoration-muted/80" aria-label={`Was ${was}`}>{was}</s>
              <Pill className="self-center bg-fox-soft text-fox">
                <TrendingDown className="size-3" /> {item.onSale ? (off >= 1 ? `${off}% off` : "Sale") : "Price drop"}
              </Pill>
            </>
          )}
        </div>
        {item.note && (
          <div className="rounded-2xl bg-surface-2 px-3 py-2"><p className="line-clamp-3 whitespace-pre-line break-words text-sm text-ink/80">{item.note}</p></div>
        )}

        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          {item.url && (
            <a href={item.url} target="_blank" rel="noopener noreferrer nofollow"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3.5 text-sm font-medium transition hover:border-pink/40 hover:bg-surface-2">
              View in store <ExternalLink className="size-3.5" />
            </a>
          )}
          {canClaim && (mine ? (
            <button onClick={onUnclaim}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-fox-soft px-3.5 text-sm font-medium text-fox transition hover:brightness-95">
              <Check className="size-4" /> I'm getting this
            </button>
          ) : !fullyClaimed ? (
            <button onClick={onClaim}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-pink px-3.5 text-sm font-medium text-white transition hover:bg-pink-strong dark:text-[#1f1720]">
              <Gift className="size-4" /> I'll get this
            </button>
          ) : null)}
        </div>
        {claims && claimed > 0 && !fullyClaimed && (
          <p className="text-xs text-muted">{claimed} of {item.quantity} claimed{others.length ? ` by ${others.join(", ")}` : ""}</p>
        )}
      </div>
    </motion.article>
  );
}

export function ItemSkeletonGrid() {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton h-80 rounded-3xl" />)}
    </div>
  );
}
