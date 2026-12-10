import { motion } from "framer-motion";
import { AlertCircle, Check, ExternalLink, Gift, Pencil, RefreshCw, TrendingDown } from "lucide-react";
import type { Claim, Item } from "../lib/api";
import { formatPrice, hostOf, PRIORITIES } from "../lib/format";
import { Fox } from "./Fox";
import { Button, ctl, Pill } from "./ui";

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

/** Chips that sit on top of the picture: frosted glass, so they read on any photo. */
const onPhoto =
  "inline-flex h-6 items-center gap-1 rounded-chip bg-[rgba(18,18,21,0.66)] px-2 text-[11px] font-semibold text-white " +
  "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] backdrop-blur-[24px] backdrop-saturate-[1.7]";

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
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
      transition={{ type: "spring", stiffness: 380, damping: 34 }}
      className={`group relative flex flex-col rounded-card p-2 transition-[background-color,box-shadow] duration-150 ${
        isNew ? "bg-fill-hover shadow-[inset_0_0_0_1px_var(--accent-line)]" : "bg-fill shadow-[inset_0_0_0_1px_var(--border)] hover:bg-fill-hover"
      } ${fullyClaimed && !mine ? "opacity-60" : ""}`}
    >
      <div className="relative aspect-[16/11] overflow-hidden rounded-ctl sm:aspect-[4/3]">
        {pending ? (
          <div className="skeleton grid size-full place-items-center">
            <div className="flex flex-col items-center gap-2 text-sm text-muted">
              <Fox size={44} perk />
              <span>Sniffing out the details…</span>
            </div>
          </div>
        ) : item.imageUrl ? (
          <div className="photo size-full">
            <img src={item.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"
              className="size-full object-contain p-4 transition-transform duration-500 ease-out group-hover:scale-[1.03]" />
          </div>
        ) : (
          <div className="grid size-full place-items-center bg-fill-hover">
            <Gift className="size-10 text-faint" strokeWidth={1.5} />
          </div>
        )}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          {isNew && <span className={`${onPhoto} !bg-accent !text-white`}>New</span>}
          {item.priority !== 2 && (
            <span className={onPhoto}>{pr.key && <span className="size-1.5 rounded-full bg-accent" />}{pr.label}</span>
          )}
          {item.quantity > 1 && <span className={onPhoto}>×{item.quantity}</span>}
        </div>
        {fullyClaimed && (
          <div className="glass absolute inset-x-2 bottom-2 flex items-center justify-center gap-1.5 rounded-ctl py-1.5 text-sm font-semibold text-ink">
            <Check className="size-4 text-accent" /> {mine ? "You're getting this" : `Taken${others.length ? ` by ${others.join(", ")}` : ""}`}
          </div>
        )}
        {onEdit && (
          <button onClick={onEdit} aria-label="Edit item"
            className="glass absolute right-2 top-2 grid size-9 place-items-center rounded-ctl text-ink opacity-100 transition-opacity duration-150 hover:bg-accent hover:text-white focus:opacity-100 sm:size-8 sm:opacity-0 sm:group-hover:opacity-100">
            <Pencil className="size-3.5" />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 px-2 pb-2 pt-3">
        <div className="flex items-center gap-2 text-xs text-faint">
          <span className="truncate">{item.storeName ?? hostOf(item.url) ?? "Added by hand"}</span>
          {item.fetchStatus === "failed" && (onRetry ? (
            <button onClick={onRetry} title="The store didn't share its details last time. Tap to try again."
              className="inline-flex items-center gap-1 rounded-chip text-muted transition-colors hover:text-ink">
              <RefreshCw className="size-3" /> Try again
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-muted" title="The store didn't share its details. You can fill them in by hand.">
              <AlertCircle className="size-3" /> Add details
            </span>
          ))}
        </div>
        {pending ? (
          <div className="space-y-2 py-0.5"><div className="skeleton h-3.5 w-4/5 rounded-chip" /><div className="skeleton h-3.5 w-2/5 rounded-chip" /></div>
        ) : (
          <h3 className="line-clamp-2 text-[14px] font-semibold leading-snug" title={item.title}>{item.title || "Untitled item"}</h3>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {price && <span className="font-display text-xl font-semibold tabular-nums">{price}</span>}
          {was && (
            <>
              <s className="text-sm text-faint decoration-faint/80 tabular-nums" aria-label={`Was ${was}`}>{was}</s>
              <Pill tone="accent">
                <TrendingDown className="size-3" /> {item.onSale ? (off >= 1 ? `${off}% off` : "Sale") : "Price drop"}
              </Pill>
            </>
          )}
        </div>
        {item.note && (
          <p className="line-clamp-3 whitespace-pre-line break-words rounded-ctl bg-well px-2.5 py-2 text-sm leading-relaxed text-muted shadow-[inset_0_0_0_1px_var(--border)]">{item.note}</p>
        )}

        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          {item.url && (
            <a href={item.url} target="_blank" rel="noopener noreferrer nofollow"
              className={`${ctl.base} ${ctl.size.sm} ${ctl.variant.secondary}`}>
              View in store <ExternalLink className="size-3.5" />
            </a>
          )}
          {canClaim && (mine ? (
            <Button size="sm" variant="secondary" onClick={onUnclaim} className="!text-accent-hi">
              <Check className="size-3.5" /> I'm getting this
            </Button>
          ) : !fullyClaimed ? (
            <Button size="sm" onClick={onClaim}><Gift className="size-3.5" /> I'll get this</Button>
          ) : null)}
        </div>
        {claims && claimed > 0 && !fullyClaimed && (
          <p className="text-xs text-faint">{claimed} of {item.quantity} claimed{others.length ? ` by ${others.join(", ")}` : ""}</p>
        )}
      </div>
    </motion.article>
  );
}

export function ItemSkeletonGrid() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton h-80 rounded-card" />)}
    </div>
  );
}
