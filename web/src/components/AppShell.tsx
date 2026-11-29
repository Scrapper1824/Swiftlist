import { AnimatePresence, motion } from "framer-motion";
import { Crown, LogOut, Monitor, Moon, Settings, Sun } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "../lib/auth";
import { getTheme, setTheme, type Theme } from "../lib/theme";
import { useUpdateAvailable } from "../lib/updates";
import { Wordmark } from "./Fox";

export function ThemeSwitch() {
  const [theme, set] = useState<Theme>(getTheme());
  const opts: [Theme, typeof Sun, string][] = [["light", Sun, "Light"], ["system", Monitor, "System"], ["dark", Moon, "Dark"]];
  return (
    <div className="flex rounded-full bg-surface-2 p-1">
      {opts.map(([t, Icon, label]) => (
        <button key={t} aria-label={label} title={label}
          onClick={() => { setTheme(t); set(t); }}
          className={`relative grid h-9 flex-1 place-items-center rounded-full px-3 text-muted transition ${theme === t ? "text-ink" : "hover:text-ink"}`}>
          {theme === t && <motion.span layoutId="theme-pill" className="absolute inset-0 rounded-full bg-surface shadow-card" />}
          <Icon className="relative size-4" />
        </button>
      ))}
    </div>
  );
}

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
        toast.success("Swiftlist is updated to the newest version.", { icon: "🦊" });
      }
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  if (!user) return null;
  const initials = user.displayName.split(/\s+/).map((s) => s[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-label="Account menu"
        className="relative grid size-10 place-items-center rounded-full bg-gradient-to-br from-pink to-fox font-semibold text-white shadow-card transition hover:scale-105">
        {initials}
        {hasUpdate && <span className="absolute right-0 top-0 size-3 rounded-full border-2 border-bg bg-fox" aria-label="Update available" />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 z-40 mt-2 w-64 origin-top-right rounded-2xl border border-line bg-surface p-2 shadow-lift">
            <div className="px-3 py-2">
              <div className="font-medium">{user.displayName}</div>
              <div className="truncate text-sm text-muted">{user.email}</div>
            </div>
            <div className="px-2 py-2"><ThemeSwitch /></div>
            {user.isAdmin && (
              <Link to="/admin" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-surface-2">
                <Crown className="size-4 text-muted" /> Admin
                {hasUpdate && <span className="ml-auto rounded-full bg-fox-soft px-2 py-0.5 text-xs font-medium text-fox">Update</span>}
              </Link>
            )}
            <Link to="/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-surface-2">
              <Settings className="size-4 text-muted" /> Settings
            </Link>
            <button onClick={async () => { await logout(); nav("/login"); }}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-surface-2">
              <LogOut className="size-4 text-muted" /> Sign out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function AppShell({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const { user } = useAuth();
  return (
    <div className="bg-blush min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line/60 bg-bg/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to={user ? "/lists" : "/"} className="rounded-xl"><Wordmark size={32} /></Link>
          <div className="flex items-center gap-2">
            {right}
            {user ? <UserMenu /> : (
              <Link to="/login" className="rounded-full px-4 py-2 text-sm font-medium text-pink-strong hover:bg-pink-soft">Sign in</Link>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-[max(6rem,env(safe-area-inset-bottom))] pt-6 sm:px-6 sm:pt-10">{children}</main>
    </div>
  );
}

export function PageFade({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: "easeOut" }}>
      {children}
    </motion.div>
  );
}
