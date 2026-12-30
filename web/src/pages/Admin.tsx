import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, CircleAlert, Copy, Crown, Download, GitCommitHorizontal, Power, RefreshCw, Sparkles, Trash2, UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, Avatar, PageFade, PageHead } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { Button, Field, IconButton, Input, Pill } from "../components/ui";
import { api, type LegalDetails, type UpdateInfo } from "../lib/api";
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
    <motion.div className="scrim fixed inset-0 z-[60] grid place-items-center px-6 text-center"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="glass-heavy flex max-w-sm flex-col items-center rounded-[20px] px-7 py-8">
        <Fox size={56} perk />
        <h2 className="mt-4 font-display text-xl font-semibold">Updating Swiftlist…</h2>
        <p className="mt-1.5 leading-relaxed text-muted">The fox is fetching the newest version and rebuilding. This usually takes a minute or two. The page reloads by itself when it's done.</p>
        <div className="mt-6 h-1 w-56 overflow-hidden rounded-full bg-fill-active">
          <motion.div className="h-full w-1/3 rounded-full bg-accent"
            animate={{ x: ["-100%", "300%"] }} transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }} />
        </div>
      </div>
    </motion.div>
  );
}

/** A quiet inset note inside a card. */
const note = "mt-4 flex gap-2.5 rounded-ctl bg-well p-3.5 text-sm leading-relaxed text-muted shadow-[inset_0_0_0_1px_var(--border)]";
const chip = "rounded-chip bg-fill-active px-1.5 py-0.5 font-mono text-xs text-ink";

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
    <section className="card p-5">
      <h2 className="text-[14px] font-semibold">Store reader</h2>
      <p className="mt-1 text-sm text-muted">
        Some stores turn away Swiftlist's quick check. Swiftlist then opens the link in a hidden browser to read the name, price and picture.
      </p>
      {b.status === "ready" ? (
        <div className={`${note} items-center`}>
          <CheckCircle2 className="size-4 shrink-0 text-ok" /><span>The hidden browser is ready.</span>
        </div>
      ) : b.status === "off" ? (
        <p className={note}>
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-faint" />Turned off with SWIFTLIST_BROWSER in .env.
        </p>
      ) : (
        <div className="mt-4 rounded-ctl bg-well p-3.5 text-sm leading-relaxed text-muted shadow-[inset_0_0_0_1px_var(--border)]">
          <p className="flex gap-2.5 text-ink"><CircleAlert className="mt-0.5 size-4 shrink-0 text-accent" />
            Not set up yet, so stores that block Swiftlist only get a name from their link.</p>
          {b.platform === "linux" ? (
            <>
              <p className="mt-3 text-muted">Run this once on the server, then press Try again on those items:</p>
              <code className="mt-2 block overflow-x-auto whitespace-nowrap rounded-chip bg-well px-2.5 py-1.5 font-mono text-xs text-ink shadow-[inset_0_0_0_1px_var(--border)]">{linuxCmd}</code>
            </>
          ) : (
            <p className="mt-3 text-muted">Install Google Chrome or Microsoft Edge on this computer and Swiftlist will use it.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** Whether new accounts need an invite, the invites themselves, and the limits every account gets. */
function SignupsCard() {
  const [s, setS] = useState<SiteSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SiteSettings>("/admin/settings").then(setS).catch(() => {});
  }, []);
  if (!s) return null;
  async function toggle() {
    if (!s!.signupsOpen && !window.confirm("Let anyone on the internet create an account?")) return;
    setBusy(true);
    try {
      const r = await api<SiteSettings>("/admin/settings", { method: "PATCH", body: { signupsOpen: !s!.signupsOpen } });
      setS(r);
      toast.success(r.signupsOpen ? "Anyone can create an account now." : "Swiftlist is invite only now.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const l = s.limits;
  const show = (n: number) => (n ? n.toLocaleString() : "no limit");
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-[14px] font-semibold">Sign-ups</h2>
          <p className="mt-1 text-sm text-muted">
            {s.signupsOpen ? "Anyone who can open this Swiftlist can create an account." : "Invite only. Nobody can create an account without an invite from you."}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={toggle} loading={busy}>
          {s.signupsOpen ? "Make invite only" : "Open to everyone"}
        </Button>
      </div>
      {!s.signupsOpen && <Invites />}
      <p className={note}>
        Each account can have {show(l.listsPerUser)} lists of up to {show(l.itemsPerList)} items, check {show(l.linkChecksPerDay)} links
        and run {show(l.importsPerDay)} imports a day. At most {show(l.signupsPerHour)} new accounts an hour
        {l.maxUsers ? `, and ${l.maxUsers.toLocaleString()} accounts in total` : ""}. You aren't limited. Change these with the LIMIT_ settings in .env.
      </p>
    </section>
  );
}

type Invite = { id: string; label: string; createdAt: number; expiresAt: number };

/** Makes invite links and lists the ones nobody has used yet. */
function Invites() {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [label, setLabel] = useState("");
  const [made, setMade] = useState<{ invite: Invite; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<{ invites: Invite[] }>("/admin/invites").then((r) => setInvites(r.invites)).catch((e) => toast.error((e as Error).message));
  useEffect(() => { load(); }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      setMade(await api<{ invite: Invite; url: string }>("/admin/invites", { body: { label } }));
      setLabel("");
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(made!.url);
      toast.success("Invite link copied.");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it yourself.");
    }
  }

  async function cancel(i: Invite) {
    try {
      await api(`/admin/invites/${i.id}`, { method: "DELETE" });
      toast("Invite cancelled. Its link doesn't work anymore.");
      if (made?.invite.id === i.id) setMade(null);
    } catch (e) {
      toast.error((e as Error).message);
    }
    load();
  }

  return (
    <div className="mt-4">
      <form onSubmit={create} className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Who is it for?" hint="Optional"><Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="Grandma" /></Field>
        </div>
        <Button type="submit" loading={busy}>{!busy && <UserPlus className="size-4" />} Create invite</Button>
      </form>
      {made && (
        <div className="mt-3 rounded-ctl bg-well p-3.5 shadow-[inset_0_0_0_1px_var(--accent-line)]">
          <p className="text-sm text-muted">Send this link{made.invite.label && <> to <b className="font-semibold text-ink">{made.invite.label}</b></>}. It makes one account and works for 7 days. You won't see it again after you leave this page.</p>
          <div className="mt-2.5 flex items-center gap-2">
            <code className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap rounded-chip bg-fill-active px-2 py-1.5 font-mono text-xs text-ink">{made.url}</code>
            <Button size="sm" onClick={copy}><Copy className="size-4" /> Copy</Button>
          </div>
        </div>
      )}
      {invites.length > 0 && (
        <ul className="-mx-2 mt-3 space-y-0.5" aria-label="Unused invites">
          {invites.map((i) => (
            <li key={i.id} className="flex items-center gap-3 rounded-ctl px-2 py-1.5 transition-colors hover:bg-fill-hover">
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{i.label || "Invite"}</div>
                <div className="text-sm text-faint">Not used yet · works until {new Date(i.expiresAt).toLocaleDateString()}</div>
              </div>
              <IconButton onClick={() => cancel(i)} title="Cancel invite" aria-label={`Cancel invite${i.label ? ` for ${i.label}` : ""}`} className="hover:!bg-bad-soft hover:!text-bad">
                <Trash2 className="size-4" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Who runs the site and how to reach them. The privacy policy, terms and copyright pages show this to everyone. */
function LegalCard() {
  const [d, setD] = useState<LegalDetails | null>(null);
  const [saved, setSaved] = useState<LegalDetails | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<LegalDetails>("/admin/legal").then((r) => { setD(r); setSaved(r); }).catch(() => {});
  }, []);
  if (!d || !saved) return null;
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<LegalDetails>("/admin/legal", { method: "PUT", body: d });
      setD(r);
      setSaved(r);
      toast.success("Saved. The legal pages show it now.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const set = (k: keyof LegalDetails) => (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, [k]: e.target.value });
  const missing = [!saved.operatorName && "your name", !saved.contactEmail && "a contact email", !saved.location && "where you are"].filter(Boolean);
  const link = "text-accent-hi hover:underline";
  return (
    <form onSubmit={save} className="card space-y-3.5 p-5">
      <div>
        <h2 className="text-[14px] font-semibold">Legal pages</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Your <Link to="/privacy" className={link}>Privacy Policy</Link>, <Link to="/terms" className={link}>Terms</Link> and <Link to="/copyright" className={link}>Copyright</Link> pages
          show these details to everyone, so only enter what you're happy to make public.
        </p>
      </div>
      {missing.length > 0 && (
        <p className={note}><CircleAlert className="mt-0.5 size-4 shrink-0 text-accent" /><span>The legal pages aren't complete yet. Still missing: {missing.join(", ")}.</span></p>
      )}
      <Field label="Who runs this site" hint="Your name or business name"><Input value={d.operatorName} onChange={set("operatorName")} maxLength={100} /></Field>
      <Field label="Contact email" hint="For privacy, legal and problem reports"><Input type="email" value={d.contactEmail} onChange={set("contactEmail")} maxLength={200} /></Field>
      <Field label="State and country" hint="Whose laws apply, and where the server is"><Input value={d.location} onChange={set("location")} maxLength={100} placeholder="Ohio, USA" /></Field>
      <Field label="Mailing address" hint="Optional, for copyright notices"><Input value={d.postalAddress} onChange={set("postalAddress")} maxLength={300} /></Field>
      <Field label="Phone" hint="Optional, for copyright notices"><Input type="tel" value={d.phone} onChange={set("phone")} maxLength={40} /></Field>
      <Button type="submit" loading={busy}>Save</Button>
    </form>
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
        <div className="mx-auto max-w-2xl space-y-3">
          <div className="mb-6"><PageHead eyebrow={<><Crown className="size-3.5" /> Admin</>} title="Your Swiftlist" /></div>

          <section className="card p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-[14px] font-semibold">Updates</h2>
                <p className="mt-1 text-sm text-muted">
                  {info?.current.shortSha ? (
                    <>Running version <code className={chip}>{info.current.shortSha}</code>
                      {info.current.date && <> from {timeAgo(new Date(info.current.date).getTime())}</>}
                      {info.current.branch && <> on <code className={chip}>{info.current.branch}</code></>}</>
                  ) : info ? "Version unknown" : "Checking…"}
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => check(true)} loading={checking}>
                {!checking && <RefreshCw className="size-4" />} Check now
              </Button>
            </div>

            <div className="mt-4">
              {!info ? (
                <div className="skeleton h-16 rounded-ctl" />
              ) : info.behind > 0 ? (
                <div className="rounded-ctl bg-well p-4 shadow-[inset_0_0_0_1px_var(--accent-line)]">
                  <div className="flex items-center gap-2 font-semibold">
                    <Sparkles className="size-4 text-accent" /> {info.behind} {info.behind === 1 ? "update is" : "updates are"} ready
                  </div>
                  <ul className="mt-3 space-y-1.5 text-sm text-muted">
                    {info.commits.map((c) => (
                      <li key={c.sha} className="flex gap-2">
                        <GitCommitHorizontal className="mt-0.5 size-4 shrink-0 text-faint" />
                        <span>{c.subject}</span>
                      </li>
                    ))}
                  </ul>
                  {info.reason ? (
                    <p className="mt-4 flex gap-2 text-sm text-muted"><CircleAlert className="mt-0.5 size-4 shrink-0 text-accent" />{info.reason}</p>
                  ) : (
                    <Button className="mt-4" onClick={update} loading={updating}>
                      {!updating && <Download className="size-4" />} Update Swiftlist
                    </Button>
                  )}
                </div>
              ) : upToDate ? (
                <div className={`${note} !mt-0 items-center`}>
                  <CheckCircle2 className="size-4 shrink-0 text-ok" />
                  <span>You're on the newest version. Last checked {timeAgo(info.checkedAt)}.</span>
                </div>
              ) : (
                <p className={`${note} !mt-0`}><CircleAlert className="mt-0.5 size-4 shrink-0 text-accent" />{info.reason}</p>
              )}
              {info?.lastUpdate?.state === "failed" && (
                <p className="mt-3 text-sm text-bad">The last update attempt failed and was rolled back: {info.lastUpdate.error}</p>
              )}
            </div>
          </section>

          <BrowserCard />

          <SignupsCard />

          <LegalCard />

          <section className="card p-5">
            <h2 className="text-[14px] font-semibold">People</h2>
            <p className="mt-1 text-sm text-muted">Everyone with an account on this Swiftlist.</p>
            <ul className="-mx-2 mt-3 space-y-0.5">
              {(users ?? []).map((u) => (
                <li key={u.id} className="flex items-center gap-3 rounded-ctl px-2 py-2 transition-colors hover:bg-fill-hover">
                  <Avatar name={u.displayName} size={34} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-semibold">
                      <span className="truncate">{u.displayName}</span>
                      {u.isAdmin && <Pill tone="accent">Admin</Pill>}
                      {u.disabled && <Pill>Turned off</Pill>}
                    </div>
                    <div className="truncate text-sm text-faint">
                      {u.email} · {u.listCount} {u.listCount === 1 ? "list" : "lists"}, {u.itemCount} {u.itemCount === 1 ? "item" : "items"} · joined {timeAgo(u.createdAt)}
                    </div>
                  </div>
                  {!u.isAdmin && (
                    <div className="flex shrink-0 gap-0.5">
                      <IconButton onClick={() => setDisabled(u, !u.disabled)} title={u.disabled ? "Turn on" : "Turn off"}
                        aria-label={u.disabled ? `Turn on ${u.displayName}` : `Turn off ${u.displayName}`}
                        className={u.disabled ? "!text-accent" : ""}>
                        <Power className="size-4" />
                      </IconButton>
                      <IconButton onClick={() => remove(u)} title="Delete account" aria-label={`Delete ${u.displayName}`}
                        className="hover:!bg-bad-soft hover:!text-bad">
                        <Trash2 className="size-4" />
                      </IconButton>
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
