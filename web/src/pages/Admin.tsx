import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, CircleAlert, Crown, Download, GitCommitHorizontal, Power, RefreshCw, Sparkles, Trash2, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, PageFade } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { Button, Pill } from "../components/ui";
import { api, type UpdateInfo } from "../lib/api";
import { useAuth } from "../lib/auth";
import { timeAgo } from "../lib/format";
import { setCachedUpdate } from "../lib/updates";

type AdminUser = {
  id: string; email: string; displayName: string; isAdmin: boolean; createdAt: number; disabled: boolean; listCount: number; itemCount: number;
};
type Limits = { listsPerUser: number; itemsPerList: number; linkChecksPerDay: number; importsPerDay: number; signupsPerHour: number; maxUsers: number };
type SiteSettings = { signupsOpen: boolean; limits: Limits };

async function waitForRestart(fromSha: string | null): Promise<string | null> {
  const started = Date.now();
  let sawDown = false;
  while (Date.now() - started < 15 * 60_000) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const r = await fetch("/api/health", { cache: "no-store" });
      if (!r.ok) { sawDown = true; continue; }
      const { version } = (await r.json()) as { version: string | null };
      if (sawDown || version !== fromSha) return version;
    } catch {
      sawDown = true;
    }
  }
  throw new Error("Swiftlist didn't come back. Check the window where it's running.");
}

function UpdatingOverlay() {
  return (
    <motion.div className="fixed inset-0 z-[60] grid place-items-center bg-bg/90 px-6 text-center"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="flex max-w-sm flex-col items-center">
        <Fox size={96} perk />
        <h2 className="mt-5 font-display text-2xl font-semibold">Updating Swiftlist…</h2>
        <p className="mt-2 text-muted">The fox is fetching the newest version and rebuilding. This usually takes a minute or two. The page reloads by itself when it's done.</p>
        <div className="mt-6 h-1.5 w-56 overflow-hidden rounded-full bg-pink-soft">
          <motion.div className="h-full w-1/3 rounded-full bg-gradient-to-r from-pink to-fox"
            animate={{ x: ["-100%", "300%"] }} transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }} />
        </div>
      </div>
    </motion.div>
  );
}

type BrowserInfo = { status: "off" | "ready" | "missing"; platform: string; appDir: string };

/** Shows whether the hidden browser (for stores that block plain requests) is set up. */
function BrowserCard() {
  const [b, setB] = useState<BrowserInfo | null>(null);
  useEffect(() => {
    api<BrowserInfo>("/admin/browser").then(setB).catch(() => {});
  }, []);
  if (!b) return null;
  const linuxCmd = `cd ${b.appDir} && sudo bash scripts/install-browser.sh`;
  return (
    <section className="rounded-3xl border border-line bg-surface p-6 shadow-card">
      <h2 className="font-display text-lg font-semibold">Store reader</h2>
      <p className="mt-1 text-sm text-muted">
        Some stores turn away Swiftlist's quick check. Swiftlist then opens the link in a hidden browser to read the name, price and picture.
      </p>
      {b.status === "ready" ? (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-surface-2 p-4 text-sm">
          <CheckCircle2 className="size-5 text-pink" /><span>The hidden browser is ready.</span>
        </div>
      ) : b.status === "off" ? (
        <p className="mt-4 flex gap-2 rounded-2xl bg-surface-2 p-4 text-sm text-muted">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-fox" />Turned off with SWIFTLIST_BROWSER in .env.
        </p>
      ) : (
        <div className="mt-4 rounded-2xl bg-surface-2 p-4 text-sm">
          <p className="flex gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0 text-fox" />
            Not set up yet, so stores that block Swiftlist only get a name from their link.</p>
          {b.platform === "linux" ? (
            <>
              <p className="mt-3 text-muted">Run this once on the server, then press Try again on those items:</p>
              <code className="mt-2 block overflow-x-auto whitespace-nowrap rounded-xl bg-surface px-3 py-2 text-xs">{linuxCmd}</code>
            </>
          ) : (
            <p className="mt-3 text-muted">Install Google Chrome or Microsoft Edge on this computer and Swiftlist will use it.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** Whether strangers can create accounts, and the limits every account gets. */
function SignupsCard() {
  const [s, setS] = useState<SiteSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SiteSettings>("/admin/settings").then(setS).catch(() => {});
  }, []);
  if (!s) return null;
  async function toggle() {
    setBusy(true);
    try {
      const r = await api<SiteSettings>("/admin/settings", { method: "PATCH", body: { signupsOpen: !s!.signupsOpen } });
      setS(r);
      toast.success(r.signupsOpen ? "Anyone can create an account now." : "New accounts are closed.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const l = s.limits;
  const show = (n: number) => (n ? n.toLocaleString() : "no limit");
  return (
    <section className="rounded-3xl border border-line bg-surface p-6 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold">Sign-ups</h2>
          <p className="mt-1 text-sm text-muted">
            {s.signupsOpen ? "Anyone who can open this Swiftlist can create an account." : "Closed. Only people who already have an account can sign in."}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={toggle} loading={busy}>
          {!busy && <UserPlus className="size-4" />} {s.signupsOpen ? "Close sign-ups" : "Open sign-ups"}
        </Button>
      </div>
      <p className="mt-4 rounded-2xl bg-surface-2 p-4 text-sm text-muted">
        Each account can have {show(l.listsPerUser)} lists of up to {show(l.itemsPerList)} items, check {show(l.linkChecksPerDay)} links
        and run {show(l.importsPerDay)} imports a day. At most {show(l.signupsPerHour)} new accounts an hour
        {l.maxUsers ? `, and ${l.maxUsers.toLocaleString()} accounts in total` : ""}. You aren't limited. Change these with the LIMIT_ settings in .env.
      </p>
    </section>
  );
}

export function AdminPage() {
  const { user } = useAuth();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);

  async function check(force = false) {
    setChecking(true);
    try {
      const r = await api<UpdateInfo>(`/admin/update${force ? "?refresh=1" : ""}`);
      setInfo(r);
      setCachedUpdate(r);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setChecking(false);
    }
  }

  const loadUsers = () => api<{ users: AdminUser[] }>("/admin/users").then((r) => setUsers(r.users)).catch(() => {});

  useEffect(() => {
    if (!user?.isAdmin) return;
    check();
    loadUsers();
  }, [user?.isAdmin]);

  async function setDisabled(u: AdminUser, disabled: boolean) {
    try {
      await api(`/admin/users/${u.id}`, { method: "PATCH", body: { disabled } });
      toast.success(disabled ? `${u.displayName} is turned off and signed out.` : `${u.displayName} can sign in again.`);
      loadUsers();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function remove(u: AdminUser) {
    if (!window.confirm(`Delete ${u.displayName} (${u.email}) and all of their lists? This can't be undone.`)) return;
    try {
      await api(`/admin/users/${u.id}`, { method: "DELETE" });
      toast.success(`${u.displayName}'s account is deleted.`);
      loadUsers();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  if (user && !user.isAdmin) return <Navigate to="/lists" replace />;

  async function update() {
    setUpdating(true);
    try {
      const { from } = await api<{ from: string }>("/admin/update", { method: "POST", body: {} });
      await waitForRestart(from);
      const after = await api<UpdateInfo>("/admin/update?refresh=1");
      if (after.lastUpdate?.state === "failed") {
        toast.error(`The update didn't work, so Swiftlist went back to the previous version. ${after.lastUpdate.error ?? ""}`);
        setUpdating(false);
        setInfo(after);
        return;
      }
      try { sessionStorage.setItem("swiftlist-updated", "1"); } catch { /* ignore */ }
      location.reload();
    } catch (e) {
      toast.error((e as Error).message);
      setUpdating(false);
    }
  }

  const upToDate = info && info.behind === 0 && !info.reason;

  return (
    <AppShell>
      <PageFade>
        <div className="mx-auto max-w-2xl space-y-6">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-medium text-pink-strong"><Crown className="size-4" /> Admin</p>
            <h1 className="mt-1 font-display text-3xl font-semibold">Your Swiftlist</h1>
          </div>

          <section className="rounded-3xl border border-line bg-surface p-6 shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold">Updates</h2>
                <p className="mt-1 text-sm text-muted">
                  {info?.current.shortSha ? (
                    <>Running version <code className="rounded bg-surface-2 px-1.5 py-0.5">{info.current.shortSha}</code>
                      {info.current.date && <> from {timeAgo(new Date(info.current.date).getTime())}</>}
                      {info.current.branch && <> on <code className="rounded bg-surface-2 px-1.5 py-0.5">{info.current.branch}</code></>}</>
                  ) : info ? "Version unknown" : "Checking…"}
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => check(true)} loading={checking}>
                {!checking && <RefreshCw className="size-4" />} Check now
              </Button>
            </div>

            <div className="mt-5">
              {!info ? (
                <div className="skeleton h-20 rounded-2xl" />
              ) : info.behind > 0 ? (
                <div className="rounded-2xl border border-pink/40 bg-pink-soft/40 p-4">
                  <div className="flex items-center gap-2 font-medium">
                    <Sparkles className="size-5 text-pink" /> {info.behind} {info.behind === 1 ? "update is" : "updates are"} ready
                  </div>
                  <ul className="mt-3 space-y-1.5 text-sm">
                    {info.commits.map((c) => (
                      <li key={c.sha} className="flex gap-2">
                        <GitCommitHorizontal className="mt-0.5 size-4 shrink-0 text-muted" />
                        <span>{c.subject}</span>
                      </li>
                    ))}
                  </ul>
                  {info.reason ? (
                    <p className="mt-4 flex gap-2 text-sm text-fox"><CircleAlert className="mt-0.5 size-4 shrink-0" />{info.reason}</p>
                  ) : (
                    <Button size="lg" className="mt-4" onClick={update} loading={updating}>
                      {!updating && <Download className="size-5" />} Update Swiftlist
                    </Button>
                  )}
                </div>
              ) : upToDate ? (
                <div className="flex items-center gap-3 rounded-2xl bg-surface-2 p-4 text-sm">
                  <CheckCircle2 className="size-5 text-pink" />
                  <span>You're on the newest version. Last checked {timeAgo(info.checkedAt)}.</span>
                </div>
              ) : (
                <p className="flex gap-2 rounded-2xl bg-surface-2 p-4 text-sm text-muted"><CircleAlert className="mt-0.5 size-4 shrink-0 text-fox" />{info.reason}</p>
              )}
              {info?.lastUpdate?.state === "failed" && (
                <p className="mt-3 text-sm text-fox">The last update attempt failed and was rolled back: {info.lastUpdate.error}</p>
              )}
            </div>
          </section>

          <BrowserCard />

          <SignupsCard />

          <section className="rounded-3xl border border-line bg-surface p-6 shadow-card">
            <h2 className="font-display text-lg font-semibold">People</h2>
            <p className="mt-1 text-sm text-muted">Everyone with an account on this Swiftlist.</p>
            <ul className="mt-4 divide-y divide-line">
              {(users ?? []).map((u) => (
                <li key={u.id} className="flex items-center gap-3 py-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-pink to-fox text-sm font-semibold text-white">
                    {u.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-medium">
                      {u.displayName}
                      {u.isAdmin && <Pill className="bg-pink-soft text-pink-strong">Admin</Pill>}
                      {u.disabled && <Pill className="bg-surface-2 text-muted">Turned off</Pill>}
                    </div>
                    <div className="truncate text-sm text-muted">
                      {u.email} · {u.listCount} {u.listCount === 1 ? "list" : "lists"}, {u.itemCount} {u.itemCount === 1 ? "item" : "items"} · joined {timeAgo(u.createdAt)}
                    </div>
                  </div>
                  {!u.isAdmin && (
                    <div className="flex shrink-0 gap-1">
                      <button type="button" onClick={() => setDisabled(u, !u.disabled)} title={u.disabled ? "Turn on" : "Turn off"}
                        aria-label={u.disabled ? `Turn on ${u.displayName}` : `Turn off ${u.displayName}`}
                        className={`grid size-9 place-items-center rounded-full hover:bg-surface-2 ${u.disabled ? "text-pink" : "text-muted"}`}>
                        <Power className="size-4" />
                      </button>
                      <button type="button" onClick={() => remove(u)} title="Delete account" aria-label={`Delete ${u.displayName}`}
                        className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fox">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </PageFade>
      <AnimatePresence>{updating && <UpdatingOverlay />}</AnimatePresence>
    </AppShell>
  );
}
