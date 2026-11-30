import { motion } from "framer-motion";
import { Gift, Link2, Users } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Fox, Wordmark } from "../components/Fox";
import { Button, Field, Input } from "../components/ui";
import { api, type User } from "../lib/api";
import { useAuth } from "../lib/auth";

function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-[#fbcfe8] via-[#f9a8d4] to-[#fdba74] p-12 lg:flex lg:flex-col lg:justify-between dark:from-[#4a1230] dark:via-[#5b1a3d] dark:to-[#5a2a0e]">
        <Link to="/" className="text-[#1f1720] dark:text-white"><Wordmark size={36} /></Link>
        <div className="relative z-10 max-w-md text-[#1f1720] dark:text-white">
          <motion.div initial={{ scale: 0.8, opacity: 0, rotate: -6 }} animate={{ scale: 1, opacity: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 200, damping: 16 }}>
            <Fox size={120} className="drop-shadow-xl" />
          </motion.div>
          <h2 className="mt-8 font-display text-4xl font-semibold leading-tight">Wishlists that fill themselves in.</h2>
          <ul className="mt-8 space-y-4 text-[15px]">
            {[
              [Link2, "Paste any product link and Swiftlist grabs the price and picture."],
              [Users, "Share with family. New items show up on their screen instantly."],
              [Gift, "They can claim gifts secretly, so you're still surprised."],
            ].map(([Icon, text], i) => {
              const I = Icon as typeof Gift;
              return (
                <motion.li key={i} className="flex items-start gap-3" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.2 + i * 0.1 }}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/60 dark:bg-white/10"><I className="size-4" /></span>
                  <span className="pt-1">{text as string}</span>
                </motion.li>
              );
            })}
          </ul>
        </div>
        <p className="text-sm text-[#1f1720]/60 dark:text-white/50">Self-hosted. Your lists stay on your server.</p>
        <div className="pointer-events-none absolute -bottom-24 -right-24 size-96 rounded-full bg-white/25 blur-3xl" />
      </aside>
      <section className="bg-blush flex items-center justify-center px-5 py-12">
        <motion.div className="w-full max-w-sm" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
          <Link to="/" className="mb-10 inline-block lg:hidden"><Wordmark /></Link>
          <h1 className="font-display text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-muted">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </motion.div>
      </section>
    </div>
  );
}

function useNext() {
  const loc = useLocation();
  const next = new URLSearchParams(loc.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/lists";
}

export function LoginPage() {
  const { user, setUser } = useAuth();
  const nav = useNavigate();
  const next = useNext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={next} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ user: User }>("/auth/login", { body: { email, password } });
      setUser(r.user);
      nav(next, { replace: true });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to see your lists.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
        <Field label="Password" hint={<Link to="/forgot" className="text-pink-strong hover:underline">Forgot it?</Link>}>
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>Sign in</Button>
      </form>
      <SignupHint next={next} />
    </AuthLayout>
  );
}

function SignupHint({ next }: { next: string }) {
  const { signupsOpen } = useAuth();
  if (!signupsOpen) return null;
  return (
    <p className="mt-6 text-center text-sm text-muted">
      New here? <Link to={`/signup${next !== "/lists" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-pink-strong hover:underline">Create an account</Link>
    </p>
  );
}

export function SignupPage() {
  const { user, setUser, signupsOpen } = useAuth();
  const nav = useNavigate();
  const next = useNext();
  // "website" is a trap field hidden from people; sign-up bots fill it in and get turned away.
  const [form, setForm] = useState({ displayName: "", email: "", password: "", website: "" });
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={next} replace />;
  if (!signupsOpen) {
    return (
      <AuthLayout title="New accounts are closed" subtitle="This Swiftlist isn't taking new sign-ups right now.">
        <div className="rounded-2xl border border-line bg-surface p-5 text-[15px]">
          Ask the person who runs it to open sign-ups, or sign in if you already have an account.
        </div>
        <p className="mt-6 text-center text-sm"><Link to="/login" className="font-medium text-pink-strong hover:underline">Sign in</Link></p>
      </AuthLayout>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ user: User }>("/auth/signup", { body: form });
      setUser(r.user);
      toast.success(`Welcome to Swiftlist, ${r.user.displayName}!`);
      nav(next, { replace: true });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <AuthLayout title="Create your account" subtitle="It takes ten seconds. Then start wishing.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Your name"><Input autoComplete="name" required value={form.displayName} onChange={set("displayName")} autoFocus placeholder="What family calls you" /></Field>
        <Field label="Email"><Input type="email" autoComplete="email" required value={form.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="8+ characters"><Input type="password" autoComplete="new-password" minLength={8} required value={form.password} onChange={set("password")} /></Field>
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} /></label>
        </div>
        <Button type="submit" size="lg" className="w-full" loading={busy}>Create account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have one? <Link to={`/login${next !== "/lists" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-pink-strong hover:underline">Sign in</Link>
      </p>
    </AuthLayout>
  );
}

export function ForgotPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/auth/forgot", { body: { email } });
      setSent(true);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthLayout title="Reset your password" subtitle="We'll send you a link to choose a new one.">
      {sent ? (
        <div className="rounded-2xl border border-line bg-surface p-5 text-[15px]">
          If an account exists for <b>{email}</b>, a reset link is on its way. It works for one hour.
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
          <Button type="submit" size="lg" className="w-full" loading={busy}>Send reset link</Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm"><Link to="/login" className="font-medium text-pink-strong hover:underline">Back to sign in</Link></p>
    </AuthLayout>
  );
}

export function ResetPage() {
  const { token } = useParams();
  const nav = useNavigate();
  const { setUser } = useAuth();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/auth/reset", { body: { token, password } });
      const me = await api<{ user: User }>("/me");
      setUser(me.user);
      toast.success("Password updated.");
      nav("/lists", { replace: true });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthLayout title="Choose a new password" subtitle="Make it something you'll remember.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" hint="8+ characters">
          <Input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>Save password</Button>
      </form>
    </AuthLayout>
  );
}

export function SetupPage() {
  const { needsSetup, setNeedsSetup, setUser } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ displayName: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  if (!needsSetup) return <Navigate to="/lists" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ user: User }>("/setup", { body: form });
      setUser(r.user);
      setNeedsSetup(false);
      toast.success("You're the admin. Welcome to your own Swiftlist!", { icon: "🦊" });
      nav("/lists", { replace: true });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <AuthLayout title="Set up Swiftlist" subtitle="Create the admin account. It can update Swiftlist and see who has joined.">
      <div className="mb-6 flex items-center gap-3 rounded-2xl bg-pink-soft/60 p-3 text-sm">
        <span className="text-xl">👑</span>
        <span>This is a fresh install. The first account you make here becomes the admin.</span>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Your name"><Input autoComplete="name" required value={form.displayName} onChange={set("displayName")} autoFocus /></Field>
        <Field label="Email"><Input type="email" autoComplete="email" required value={form.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="8+ characters"><Input type="password" autoComplete="new-password" minLength={8} required value={form.password} onChange={set("password")} /></Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>Create admin account</Button>
      </form>
    </AuthLayout>
  );
}
