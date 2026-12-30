import { AnimatePresence, motion } from "framer-motion";
import { Crown, LogOut, Moon, Settings, Sun } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "../lib/auth";
import { getTheme, setTheme, type Theme } from "../lib/theme";
import { useUpdateAvailable } from "../lib/updates";
import { Wordmark } from "./Fox";
import { api, type User } from "../lib/api";
import { LegalLinks } from "./LegalLinks";
import { Button, ctl, Pill } from "./ui";

export function ThemeSwitch() {
  const [theme, set] = useState<Theme>(getTheme());
  const opts: [Theme, typeof Sun, string][] = [["dark", Moon, "Dark"], ["light", Sun, "Light"]];
  return (
    <div className="segmented">
      {opts.map(([t, Icon, label]) => (
        <button key={t} type="button" aria-pressed={theme === t}
          onClick={() => { setTheme(t); set(t); }}
          className="segment flex-1">
          {theme === t && <motion.span layoutId="theme-thumb" className="segment-thumb" transition={{ duration: 0.18 }} />}
          <Icon className="relative size-3.5" /><span className="relative">{label}</span>
        </button>
      ))}
    </div>
  );
}

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).map((s) => s[0]).join("").slice(0, 2).toUpperCase();
  return (
    <span style={{ width: size, height: size, fontSize: Math.round(size * 0.34) }}
      className="grid shrink-0 place-items-center rounded-full bg-fill-active font-display font-semibold text-muted shadow-[inset_0_0_0_1px_var(--border-strong)]">
      {initials}
    </span>
  );
}

const menuItem = "flex w-full items-center gap-2.5 rounded-[9px] px-[9px] py-2 text-left text-[13px] transition-colors hover:bg-fill-active";

function UserMenu() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const hasUpdate = useUpdateAvailable(!!user?.isAdmin);
  useEffect(() => {
    try {
      if (sessionStorage.getItem("swiftlist-updated")) {
        sessionStorage.removeItem("swiftlist-updated");
        toast.success("Swiftlist is updated to the newest version.");
      }
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  if (!user) return null;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-label="Account menu" aria-expanded={open}
        className="relative grid place-items-center rounded-full transition-opacity hover:opacity-85">
        <Avatar name={user.displayName} size={34} />
        {hasUpdate && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-accent shadow-[0_0_0_2px_var(--panel)]" aria-label="Update available" />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="glass absolute right-0 z-40 mt-2 w-64 origin-top-right rounded-card p-[5px]">
            <div className="flex items-center gap-2.5 px-[9px] py-2">
              <Avatar name={user.displayName} size={32} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold">{user.displayName}</div>
                <div className="truncate text-xs text-faint">{user.email}</div>
              </div>
            </div>
            <div className="px-1 pb-1.5 pt-1"><ThemeSwitch /></div>
            <div className="mx-1.5 my-[5px] h-px bg-border" />
            {user.isAdmin && (
              <Link to="/admin" onClick={() => setOpen(false)} className={menuItem}>
                <Crown className="size-4 text-muted" /> Admin
                {hasUpdate && <Pill tone="accent" className="ml-auto">Update</Pill>}
              </Link>
            )}
            <Link to="/settings" onClick={() => setOpen(false)} className={menuItem}>
              <Settings className="size-4 text-muted" /> Settings
            </Link>
            <button onClick={async () => { await logout(); nav("/login"); }} className={menuItem}>
              <LogOut className="size-4 text-muted" /> Sign out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Asks people who joined before the current terms to agree to them. They can keep reading (and leave) without agreeing. */
function TermsNotice() {
  const { setUser } = useAuth();
  const [busy, setBusy] = useState(false);
  async function agree() {
    setBusy(true);
    try {
      setUser((await api<{ user: User }>("/me/terms", { body: {} })).user);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  }
  const link = "font-medium text-accent-hi hover:underline";
  return (
    <section aria-label="Updated terms" className="card mb-6 flex flex-wrap items-center justify-between gap-3 p-3.5 pl-4">
      <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-muted">
        Swiftlist has new <Link to="/terms" className={link}>Terms</Link> and a new <Link to="/privacy" className={link}>Privacy Policy</Link>.
        By pressing the button you confirm you're 13 or older and agree to the Terms. If you don't agree, you can delete your account in <Link to="/settings" className={link}>Settings</Link>.
      </p>
      <Button size="sm" onClick={agree} loading={busy}>I agree</Button>
    </section>
  );
}

/**
 * The page frame: a black canvas with one floating panel. The header is a
 * frosted bar pinned to the top of the panel, and content scrolls under it.
 */
export function AppShell({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const { user } = useAuth();
  return (
    <div className="min-h-dvh bg-canvas p-2">
      {/* Keeps the canvas gutter above the header while the page scrolls. */}
      <div className="fixed inset-x-0 top-0 z-30 h-2 bg-canvas" aria-hidden="true" />
      <div className="panel relative flex min-h-[calc(100dvh-16px)] flex-col">
        <header className="sticky top-2 z-30">
          {/* The glass is its own layer: a frosted parent would stop the menu below from blurring the page. */}
          <div className="glass-bar absolute inset-0 rounded-t-panel" aria-hidden="true" />
          <div className="relative mx-auto flex h-[60px] max-w-6xl items-center justify-between gap-3 px-3 sm:px-6">
            <Link to={user ? "/lists" : "/"} className="rounded-ctl px-1"><Wordmark /></Link>
            <div className="flex items-center gap-2">
              {right}
              {user ? <UserMenu /> : (
                <Link to="/login" className={`${ctl.base} ${ctl.size.md} ${ctl.variant.secondary}`}>Sign in</Link>
              )}
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-12 pt-6 sm:px-6 sm:pt-8">
          {user?.needsTerms && <TermsNotice />}
          {children}
        </main>
        <footer className="mx-auto w-full max-w-6xl px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6"><LegalLinks /></footer>
      </div>
    </div>
  );
}

export function PageFade({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.2, 0.7, 0.2, 1] }}>
      {children}
    </motion.div>
  );
}

/** Page title block: a small muted line over a heading, with actions on the right. */
export function PageHead({ eyebrow, title, actions }: { eyebrow?: ReactNode; title: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="flex items-center gap-1.5 text-sm text-muted">{eyebrow}</p>}
        <h1 className="mt-0.5 font-display text-3xl font-semibold">{title}</h1>
      </div>
      {actions}
    </div>
  );
}
