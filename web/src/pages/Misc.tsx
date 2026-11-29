import { motion } from "framer-motion";
import { ArrowRight, Gift, Link2, Radio, StickyNote } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, PageFade, ThemeSwitch } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { Button, Field, Input } from "../components/ui";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";

const FEATURES = [
  { icon: Link2, title: "Paste a link, get a card", body: "Price, picture and store fill in by themselves from almost any shop." },
  { icon: StickyNote, title: "Notes on everything", body: "Sizes, colours, \"the blue one, not the green\". Right on the item." },
  { icon: Radio, title: "Live for family", body: "Share one link. New wishes pop up on their screen the moment you add them." },
  { icon: Gift, title: "Secret claiming", body: "Family marks what they're buying so nobody doubles up, and you never see it." },
];

export function LandingPage() {
  const { user, loading } = useAuth();
  if (!loading && user) return <Navigate to="/lists" replace />;
  return (
    <AppShell>
      <section className="grid grid-cols-1 items-center gap-10 py-6 lg:grid-cols-[1.1fr_1fr] lg:py-16">
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
          <span className="inline-flex items-center gap-2 rounded-full bg-pink-soft px-3 py-1 text-sm font-medium text-pink-strong">🦊 Wishlists, but quick like a fox</span>
          <h1 className="mt-5 font-display text-[2.6rem] font-semibold leading-[1.05] tracking-tight min-[400px]:text-5xl sm:text-6xl">
            Wish for it.<br /><span className="bg-gradient-to-r from-pink to-fox bg-clip-text text-transparent">Swiftlist</span> does the rest.
          </h1>
          <p className="mt-5 max-w-lg text-lg text-muted">
            Paste a link from any store and get a beautiful card with the price and picture. Share your list with family and watch it update live.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/signup"><Button size="lg">Start your list <ArrowRight className="size-4" /></Button></Link>
            <Link to="/login"><Button size="lg" variant="secondary">I have an account</Button></Link>
          </div>
        </motion.div>
        <motion.div className="relative mx-auto w-full max-w-md" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.1, duration: 0.5 }}>
          <div className="absolute -inset-x-2 -inset-y-6 rounded-[3rem] sm:-inset-6 bg-gradient-to-br from-pink/25 to-fox/20 blur-2xl" />
          <div className="relative space-y-3 rounded-[2rem] border border-line bg-surface p-4 shadow-lift">
            {[
              ["🎧", "Wireless headphones", "$249", "Must have", "Black please!"],
              ["👟", "Running shoes", "$98", "Would love", "Size 10"],
              ["📚", "Cozy mystery box set", "$34", "Nice to have", ""],
            ].map(([e, t, p, pr, n], i) => (
              <motion.div key={t} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.3 + i * 0.12 }}
                className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
                <span className="grid size-14 place-items-center rounded-xl bg-white text-3xl">{e}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{t}</div>
                  <div className="text-sm text-muted">{pr}{n ? ` · ${n}` : ""}</div>
                </div>
                <span className="font-display font-semibold">{p}</span>
              </motion.div>
            ))}
            <div className="flex items-center gap-2 px-1 pt-1 text-sm text-muted">
              <span className="size-2 animate-pulse rounded-full bg-pink" /> Mom is viewing
            </div>
            <Fox size={64} className="absolute -right-2 -top-7 rotate-12 sm:-right-5 drop-shadow-lg" />
          </div>
        </motion.div>
      </section>
      <section className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map((f, i) => (
          <motion.div key={f.title} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.06 }}
            className="rounded-3xl border border-line/70 bg-surface p-5 shadow-card">
            <span className="grid size-10 place-items-center rounded-full bg-pink-soft text-pink-strong"><f.icon className="size-5" /></span>
            <h3 className="mt-4 font-display text-lg font-semibold">{f.title}</h3>
            <p className="mt-1 text-sm text-muted">{f.body}</p>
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
        <div className="mx-auto max-w-xl space-y-6">
          <h1 className="font-display text-3xl font-semibold">Settings</h1>
          <form onSubmit={saveName} className="space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-card">
            <h2 className="font-display text-lg font-semibold">Profile</h2>
            <Field label="Your name" hint="Shown to family on shared lists"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required /></Field>
            <Field label="Email"><Input value={user?.email ?? ""} disabled /></Field>
            <Button type="submit" loading={busy === "name"}>Save</Button>
          </form>
          <div className="space-y-3 rounded-3xl border border-line bg-surface p-6 shadow-card">
            <h2 className="font-display text-lg font-semibold">Appearance</h2>
            <div className="max-w-xs"><ThemeSwitch /></div>
          </div>
          <form onSubmit={savePw} className="space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-card">
            <h2 className="font-display text-lg font-semibold">Password</h2>
            <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required /></Field>
            <Field label="New password" hint="8+ characters"><Input type="password" autoComplete="new-password" minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required /></Field>
            <Button type="submit" loading={busy === "pw"}>Change password</Button>
          </form>
        </div>
      </PageFade>
    </AppShell>
  );
}

export function NotFoundPage() {
  return (
    <AppShell>
      <div className="mx-auto mt-10 flex max-w-md flex-col items-center text-center">
        <Fox size={110} perk />
        <h1 className="mt-5 font-display text-3xl font-semibold">This fox got lost</h1>
        <p className="mt-2 text-muted">We couldn't find that page.</p>
        <Link to="/" className="mt-6"><Button>Take me home</Button></Link>
      </div>
    </AppShell>
  );
}
