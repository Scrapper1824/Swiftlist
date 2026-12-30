import { motion } from "framer-motion";
import { ArrowRight, Download, Gift, Link2, Radio, StickyNote } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, PageFade, PageHead, ThemeSwitch } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { Button, ctl, Empty, Field, Input, Pill } from "../components/ui";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";

const FEATURES = [
  { icon: Link2, title: "Paste a link, get a card", body: "Price, picture and store fill in by themselves from almost any shop." },
  { icon: StickyNote, title: "Notes on everything", body: "Sizes, colours, \"the blue one, not the green\". Right on the item." },
  { icon: Radio, title: "Live for family", body: "Share one link. New wishes pop up on their screen the moment you add them." },
  { icon: Gift, title: "Secret claiming", body: "Family marks what they're buying so nobody doubles up, and you never see it." },
];

export function LandingPage() {
  const { user, loading, signupsOpen } = useAuth();
  if (!loading && user) return <Navigate to="/lists" replace />;
  return (
    <AppShell>
      <section className="grid grid-cols-1 items-center gap-10 py-4 lg:grid-cols-[1.1fr_1fr] lg:py-14">
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
          <Pill tone="neutral" className="!h-6 !px-2.5"><span className="size-1.5 rounded-full bg-accent" /> Wishlists, but quick like a fox</Pill>
          <h1 className="mt-5 font-display text-[34px] font-semibold leading-[1.1] min-[400px]:text-[40px] sm:text-5xl">
            Wish for it.<br />Swiftlist does the rest.
          </h1>
          <p className="mt-4 max-w-lg text-lg leading-relaxed text-muted">
            Paste a link from any store and get a clean card with the price and picture. Share your list with family and watch it update live.
          </p>
          <div className="mt-7 flex flex-wrap gap-2">
            {signupsOpen ? (
              <>
                <Link to="/signup" className={`${ctl.base} ${ctl.size.lg} ${ctl.variant.primary}`}>Start your list <ArrowRight className="size-4" /></Link>
                <Link to="/login" className={`${ctl.base} ${ctl.size.lg} ${ctl.variant.secondary}`}>I have an account</Link>
              </>
            ) : (
              <Link to="/login" className={`${ctl.base} ${ctl.size.lg} ${ctl.variant.primary}`}>Sign in <ArrowRight className="size-4" /></Link>
            )}
          </div>
          {!loading && !signupsOpen && <p className="mt-3 text-sm text-faint">New accounts are by invite only.</p>}
        </motion.div>
        <motion.div className="relative mx-auto w-full max-w-md" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08, duration: 0.35 }}>
          <div className="card relative space-y-1.5 p-2">
            {[
              ["🎧", "Wireless headphones", "$249", "Must have", "Black please!"],
              ["👟", "Running shoes", "$98", "Would love", "Size 10"],
              ["📚", "Cozy mystery box set", "$34", "Nice to have", ""],
            ].map(([e, t, p, pr, n], i) => (
              <motion.div key={t} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 + i * 0.08 }}
                className="flex items-center gap-3 rounded-ctl bg-fill p-2 pr-3 shadow-[inset_0_0_0_1px_var(--border)]">
                <span className="grid size-12 place-items-center rounded-[8px] bg-fill-active text-2xl">{e}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{t}</div>
                  <div className="text-sm text-faint">{pr}{n ? ` · ${n}` : ""}</div>
                </div>
                <span className="font-display text-lg font-semibold tabular-nums">{p}</span>
              </motion.div>
            ))}
            <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted">
              <span className="size-[7px] rounded-full bg-ok" /> Mom is viewing
            </div>
            <Fox size={52} className="absolute -right-3 -top-6 rotate-12" />
          </div>
        </motion.div>
      </section>
      <section className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map((f, i) => (
          <motion.div key={f.title} initial={{ opacity: 0, y: 8 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.05 }}
            className="card p-4">
            <span className="grid size-9 place-items-center rounded-ctl bg-fill-hover text-ink shadow-[inset_0_0_0_1px_var(--border)]"><f.icon className="size-4" /></span>
            <h3 className="mt-3.5 text-[14px] font-semibold">{f.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">{f.body}</p>
          </motion.div>
        ))}
      </section>
    </AppShell>
  );
}

export function SettingsPage() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.displayName ?? "");
  const [pw, setPw] = useState({ current: "", next: "" });
  const [busy, setBusy] = useState<string | null>(null);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    setBusy("name");
    try {
      const r = await api<{ user: User }>("/me", { method: "PATCH", body: { displayName: name } });
      setUser(r.user);
      toast.success("Name saved.");
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }
  async function savePw(e: FormEvent) {
    e.preventDefault();
    setBusy("pw");
    try {
      await api("/auth/password", { body: pw });
      setPw({ current: "", next: "" });
      toast.success("Password changed. Other devices were signed out.");
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  return (
    <AppShell>
      <PageFade>
        <div className="mx-auto max-w-xl space-y-3">
          <div className="mb-6"><PageHead title="Settings" /></div>
          <form onSubmit={saveName} className="card space-y-3.5 p-5">
            <h2 className="text-[14px] font-semibold">Profile</h2>
            <Field label="Your name" hint="Shown to family on shared lists"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required /></Field>
            <Field label="Email"><Input value={user?.email ?? ""} disabled /></Field>
            <Button type="submit" loading={busy === "name"}>Save</Button>
          </form>
          <div className="card space-y-3.5 p-5">
            <h2 className="text-[14px] font-semibold">Appearance</h2>
            <div className="max-w-[240px]"><ThemeSwitch /></div>
          </div>
          <form onSubmit={savePw} className="card space-y-3.5 p-5">
            <h2 className="text-[14px] font-semibold">Password</h2>
            <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required /></Field>
            <Field label="New password" hint="8+ characters"><Input type="password" autoComplete="new-password" minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required /></Field>
            <Button type="submit" loading={busy === "pw"}>Change password</Button>
          </form>
          <YourData />
        </div>
      </PageFade>
    </AppShell>
  );
}

/** Download everything Swiftlist holds about you, or delete it. */
function YourData() {
  const { user, setUser } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function remove(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/me", { method: "DELETE", body: { password } });
      setUser(null);
      nav("/login", { replace: true });
      toast.success("Your account and lists are deleted.");
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3.5 p-5">
      <h2 className="text-[14px] font-semibold">Your data</h2>
      <p className="text-sm leading-relaxed text-muted">
        Get a copy of your account, lists and notes as a file. The <Link to="/privacy" className="text-accent-hi hover:underline">Privacy Policy</Link> explains what's kept and why.
      </p>
      <div className="flex flex-wrap gap-2">
        <a href="/api/me/export" download className={`${ctl.base} ${ctl.size.md} ${ctl.variant.secondary}`}><Download className="size-4" /> Download my data</a>
        {!user?.isAdmin && !open && <Button type="button" variant="danger" onClick={() => setOpen(true)}>Delete my account</Button>}
      </div>
      {user?.isAdmin && <p className="text-sm text-faint">The admin account runs this Swiftlist, so it can't be deleted here.</p>}
      {open && (
        <form onSubmit={remove} className="space-y-3.5 rounded-ctl bg-well p-3.5 shadow-[inset_0_0_0_1px_var(--border)]">
          <p className="text-sm leading-relaxed text-muted">
            This deletes your account, lists, notes, share links and the gifts you marked for other people. It can't be undone.
          </p>
          <Field label="Your password"><Input type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="danger" loading={busy}>Delete everything</Button>
            <Button type="button" variant="ghost" onClick={() => { setOpen(false); setPassword(""); }}>Keep my account</Button>
          </div>
        </form>
      )}
    </section>
  );
}

export function NotFoundPage() {
  return (
    <AppShell>
      <div className="mx-auto mt-6 max-w-md">
        <Empty mark={<Fox size={34} perk />} title="This fox got lost"
          action={<Link to="/" className={`${ctl.base} ${ctl.size.md} ${ctl.variant.primary}`}>Take me home</Link>}>
          We couldn't find that page.
        </Empty>
      </div>
    </AppShell>
  );
}
