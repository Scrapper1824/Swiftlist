import { motion } from "framer-motion";
import { Crown, Gift, Link2, Users } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Fox, Wordmark } from "../components/Fox";
import { LegalLinks } from "../components/LegalLinks";
import { Button, Field, Input } from "../components/ui";
import { api, ApiError, type User } from "../lib/api";
import { useAuth } from "../lib/auth";

const PITCH: [typeof Gift, string][] = [
  [Link2, "Paste any product link and Swiftlist grabs the price and picture."],
  [Users, "Share with family. New items show up on their screen instantly."],
  [Gift, "They can claim gifts secretly, so you're still surprised."],
];

/** Two floating panels on the canvas: the pitch on the left (wide screens), the form on the right. */
function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh gap-2 bg-canvas p-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <aside className="panel hidden flex-col justify-between p-10 lg:flex">
        <Link to="/" className="self-start rounded-ctl"><Wordmark /></Link>
        <div className="max-w-md">
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
            <Fox size={72} />
          </motion.div>
          <h2 className="mt-6 font-display text-4xl font-semibold">Wishlists that fill themselves in.</h2>
          <ul className="mt-7 space-y-2">
            {PITCH.map(([I, text], i) => (
              <motion.li key={i} className="card flex items-center gap-3 p-3 text-muted" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 + i * 0.06 }}>
                <span className="grid size-8 shrink-0 place-items-center rounded-ctl bg-fill-hover text-ink shadow-[inset_0_0_0_1px_var(--border)]"><I className="size-4" /></span>
                <span>{text}</span>
              </motion.li>
            ))}
          </ul>
        </div>
        <p className="text-sm text-faint">No ads and no tracking.</p>
      </aside>
      <section className="panel flex min-h-[calc(100dvh-16px)] items-center justify-center px-5 py-12">
        <motion.div className="w-full max-w-[340px]" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
          <Link to="/" className="mb-10 inline-block rounded-ctl lg:hidden"><Wordmark /></Link>
          <h1 className="font-display text-3xl font-semibold">{title}</h1>
          <p className="mt-1.5 text-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
          <div className="mt-10"><LegalLinks center /></div>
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
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
        <Field label="Password" hint={<Link to="/forgot" className="text-accent-hi hover:underline">Forgot it?</Link>}>
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" className="mt-1.5 w-full" loading={busy}>Sign in</Button>
      </form>
      <SignupHint next={next} />
    </AuthLayout>
  );
}

function SignupHint({ next }: { next: string }) {
  const { signupsOpen } = useAuth();
  if (!signupsOpen) return <p className="mt-6 text-center text-sm text-muted">New here? Swiftlist is invite only.</p>;
  return (
    <p className="mt-6 text-center text-sm text-muted">
      New here? <Link to={`/signup${next !== "/lists" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-accent-hi hover:underline">Create an account</Link>
    </p>
  );
}

export function SignupPage() {
  const { user, loading, setUser, signupsOpen } = useAuth();
  const nav = useNavigate();
  const next = useNext();
  const { token: invite } = useParams();
  const [inviteState, setInviteState] = useState<"checking" | "ok" | "gone">("checking");
  useEffect(() => {
    if (!invite) return;
    setInviteState("checking");
    // Only a clear "no" from the server counts; if the check itself fails, let them try the form.
    api(`/invites/${encodeURIComponent(invite)}`).then(() => setInviteState("ok"))
      .catch((e) => setInviteState(e instanceof ApiError && e.status === 404 ? "gone" : "ok"));
  }, [invite]);
  // "website" is a trap field hidden from people; sign-up bots fill it in and get turned away.
  const [form, setForm] = useState({ displayName: "", email: "", password: "", website: "", agree: false });
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={next} replace />;
  if (loading || (invite && inviteState === "checking")) return null;
  if (!signupsOpen && (!invite || inviteState === "gone")) {
    return (
      <AuthLayout title={invite ? "This invite doesn't work" : "Swiftlist is invite only"}
        subtitle={invite ? "It has expired or was already used." : "You need an invite link to make an account."}>
        <div className="card p-4 leading-relaxed text-muted">
          Ask the person who runs it for {invite ? "a new invite" : "an invite"}, or sign in if you already have an account.
          You don't need an account to look at a list someone shared with you.
        </div>
        <p className="mt-6 text-center text-sm"><Link to="/login" className="font-medium text-accent-hi hover:underline">Sign in</Link></p>
      </AuthLayout>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ user: User }>("/auth/signup", { body: { ...form, invite } });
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
    <AuthLayout title={invite ? "You're invited" : "Create your account"} subtitle="It takes ten seconds. Then start wishing.">
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Your name"><Input autoComplete="name" required value={form.displayName} onChange={set("displayName")} autoFocus placeholder="What family calls you" /></Field>
        <Field label="Email"><Input type="email" autoComplete="email" required value={form.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="8+ characters"><Input type="password" autoComplete="new-password" minLength={8} required value={form.password} onChange={set("password")} /></Field>
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} /></label>
        </div>
        <label className="flex cursor-pointer items-start gap-2.5 py-1 text-sm leading-relaxed text-muted">
          <input type="checkbox" required checked={form.agree} onChange={(e) => setForm({ ...form, agree: e.target.checked })}
            className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
          <span>
            I'm 13 or older and I agree to the <Link to="/terms" target="_blank" className="font-medium text-accent-hi hover:underline">Terms</Link>.
            I've read the <Link to="/privacy" target="_blank" className="font-medium text-accent-hi hover:underline">Privacy Policy</Link>.
          </span>
        </label>
        <Button type="submit" size="lg" className="mt-1.5 w-full" loading={busy}>Create account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have one? <Link to={`/login${next !== "/lists" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-accent-hi hover:underline">Sign in</Link>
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
        <div className="card p-4 leading-relaxed text-muted">
          If an account exists for <b className="font-semibold text-ink">{email}</b>, a reset link is on its way. It works for one hour.
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3.5">
          <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
          <Button type="submit" size="lg" className="mt-1.5 w-full" loading={busy}>Send reset link</Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm"><Link to="/login" className="font-medium text-accent-hi hover:underline">Back to sign in</Link></p>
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
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="New password" hint="8+ characters">
          <Input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
        <Button type="submit" size="lg" className="mt-1.5 w-full" loading={busy}>Save password</Button>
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
      toast.success("You're the admin. Welcome to your own Swiftlist!");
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
      <div className="card mb-5 flex items-center gap-3 p-3 text-sm text-muted">
        <Crown className="size-4 shrink-0 text-accent" />
        <span>This is a fresh install. The first account you make here becomes the admin.</span>
      </div>
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Your name"><Input autoComplete="name" required value={form.displayName} onChange={set("displayName")} autoFocus /></Field>
        <Field label="Email"><Input type="email" autoComplete="email" required value={form.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="8+ characters"><Input type="password" autoComplete="new-password" minLength={8} required value={form.password} onChange={set("password")} /></Field>
        <Button type="submit" size="lg" className="mt-1.5 w-full" loading={busy}>Create admin account</Button>
      </form>
    </AuthLayout>
  );
}
