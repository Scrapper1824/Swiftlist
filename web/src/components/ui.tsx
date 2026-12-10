import { AnimatePresence, motion } from "framer-motion";
import { Loader2, X } from "lucide-react";
import { forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
};

/** Shared class names so links and selects can look like the controls below. */
export const ctl = {
  base:
    "inline-flex items-center justify-center gap-[7px] font-semibold whitespace-nowrap select-none transition-colors duration-150 " +
    "disabled:opacity-40 disabled:pointer-events-none",
  size: {
    sm: "h-8 px-3 text-sm rounded-[8px] sm:h-7 sm:px-[11px]",
    md: "h-10 px-3.5 text-[13px] rounded-ctl sm:h-[34px]",
    lg: "h-11 px-4 text-[13.5px] rounded-ctl sm:h-[38px]",
  },
  variant: {
    primary: "bg-accent text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_6px_18px_-8px_rgba(255,92,26,0.7)] hover:bg-accent-hi",
    secondary: "bg-fill-hover text-ink shadow-[inset_0_0_0_1px_var(--border)] hover:bg-fill-active",
    ghost: "text-muted hover:bg-fill-active hover:text-ink",
    danger: "text-bad hover:bg-bad-soft",
  },
  field:
    "w-full rounded-ctl bg-well px-3 text-ink shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none transition-shadow duration-150 " +
    "placeholder:text-faint focus:shadow-[inset_0_0_0_1px_var(--accent-line),0_0_0_3px_var(--accent-soft)] disabled:opacity-50",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, className = "", children, disabled, ...rest }, ref,
) {
  return (
    <button ref={ref} className={`${ctl.base} ${ctl.size[size]} ${ctl.variant[variant]} ${className}`} disabled={disabled || loading} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
});

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className = "", ...rest }, ref) {
  return <input ref={ref} className={`${ctl.field} h-10 text-[13.5px] sm:h-[34px] ${className}`} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className = "", ...rest }, ref) {
  return <textarea ref={ref} className={`${ctl.field} resize-none py-2 text-[13.5px] leading-normal ${className}`} {...rest} />;
});

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-3 text-sm font-medium text-muted">
        {label}
        {hint && <span className="text-xs font-normal text-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

const EASE_OUT = [0.2, 0.7, 0.2, 1] as const;

/**
 * Bottom sheet on phones, centred dialog on larger screens. The page behind is
 * blurred and the dialog itself is frosted glass.
 * Animates only transform and opacity (GPU-friendly) and focuses the field
 * marked `data-autofocus` after the open animation, so the keyboard and
 * focus scrolling never fight the animation.
 */
export function Sheet({ open, onClose, title, children, wide }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = prev;
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-8" role="dialog" aria-modal="true" aria-label={title}>
          <motion.div className="scrim absolute inset-0" onClick={onClose}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: "linear" }} style={{ willChange: "opacity" }} />
          <motion.div
            ref={panel}
            className={`glass-heavy relative w-full ${wide ? "sm:max-w-[640px]" : "sm:max-w-[440px]"} max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-[20px] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 sm:rounded-[20px] sm:px-[22px] sm:pb-[22px] sm:pt-[18px]`}
            initial={{ y: 24, opacity: 0, scale: 0.985 }}
            animate={{ y: 0, opacity: 1, scale: 1, transition: { duration: 0.22, ease: EASE_OUT } }}
            exit={{ y: 16, opacity: 0, scale: 0.985, transition: { duration: 0.14, ease: "easeIn" } }}
            style={{ willChange: "transform, opacity" }}
            onAnimationComplete={(def) => {
              if (def === "exit" || (typeof def === "object" && def && "opacity" in def && (def as { opacity: number }).opacity === 0)) return;
              const el = panel.current?.querySelector<HTMLElement>("[data-autofocus]");
              if (el && !panel.current?.contains(document.activeElement)) el.focus({ preventScroll: true });
            }}
          >
            <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-border-strong sm:hidden" />
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-display text-xl font-semibold">{title}</h2>
              <IconButton onClick={onClose} aria-label="Close" className="-mr-1.5"><X className="size-[18px]" /></IconButton>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/** A square, quiet button for a single icon. */
export function IconButton({ className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button"
      className={`inline-grid size-9 shrink-0 place-items-center rounded-[8px] text-muted transition-colors duration-150 hover:bg-fill-active hover:text-ink disabled:opacity-35 sm:size-[30px] ${className}`}
      {...rest}>
      {children}
    </button>
  );
}

/** Small tag. `accent` is for the few tags that matter (sale, new, must have). */
export function Pill({ children, tone = "neutral", className = "" }: { children: ReactNode; tone?: "neutral" | "accent" | "glass"; className?: string }) {
  const tones = {
    neutral: "bg-fill-active text-muted",
    accent: "bg-accent-soft text-accent-hi",
    glass: "glass text-ink",
  };
  return <span className={`inline-flex h-5 items-center gap-1 rounded-chip px-[7px] text-[11px] font-semibold ${tones[tone]} ${className}`}>{children}</span>;
}

/** Quiet empty state: a small mark, a title, a line of text and an action. */
export function Empty({ mark, title, children, action }: { mark: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-[18px] grid size-[52px] place-items-center rounded-card bg-fill-hover text-accent shadow-[inset_0_0_0_1px_var(--border)]">{mark}</div>
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      <p className="mt-1.5 max-w-sm leading-relaxed text-muted">{children}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
