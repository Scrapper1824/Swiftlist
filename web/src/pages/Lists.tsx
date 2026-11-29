import { motion } from "framer-motion";
import { Plus, Users } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, PageFade } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { Button, Field, Input, Sheet, Textarea } from "../components/ui";
import { api, type List, type ListSummary, type SharedSummary } from "../lib/api";
import { useAuth } from "../lib/auth";
import { timeAgo } from "../lib/format";

export const EMOJIS = ["🎁", "🎂", "🎄", "💍", "👶", "🏠", "🎓", "✈️", "🦊", "💖", "🎮", "📚", "👟", "🧸", "🌸", "⭐"];

function Collage({ previews, emoji }: { previews: string[]; emoji: string }) {
  if (previews.length === 0) {
    return (
      <div className="grid h-full place-items-center bg-gradient-to-br from-pink-soft to-fox-soft text-5xl">
        <span className="transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6">{emoji}</span>
      </div>
    );
  }
  return (
    <div className="grid h-full grid-cols-3 gap-0.5 bg-line">
      {[0, 1, 2].map((i) => (
        <div key={i} className="overflow-hidden bg-white">
          {previews[i] ? (
            <img src={previews[i]} alt="" loading="lazy" className="size-full object-contain p-2 transition-transform duration-500 group-hover:scale-105" />
          ) : <div className="size-full bg-surface-2" />}
        </div>
      ))}
    </div>
  );
}

function ListCard({ list, to, subtitle, index }: { list: ListSummary; to: string; subtitle: string; index: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04, duration: 0.25 }}>
      <Link to={to}
        className="group block overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-card transition duration-300 hover:-translate-y-1 hover:shadow-lift">
        <div className="relative h-36"><Collage previews={list.previews} emoji={list.emoji} /></div>
        <div className="flex items-center gap-3 p-4">
          <span className="text-2xl">{list.emoji}</span>
          <div className="min-w-0">
            <div className="truncate font-display text-lg font-semibold">{list.title}</div>
            <div className="text-sm text-muted">{subtitle}</div>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

export function NewListSheet({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (l: List) => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [emoji, setEmoji] = useState("🎁");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ list: List }>("/lists", { body: { title, description, emoji } });
      onCreated(r.list);
      setTitle(""); setDescription(""); setEmoji("🎁");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="New list">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Birthday 2027" data-autofocus /></Field>
        <Field label="Description" hint="Optional">
          <Textarea rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Sizes, favourite colours, anything that helps" />
        </Field>
        <div>
          <div className="mb-1.5 text-sm font-medium">Icon</div>
          <div className="grid grid-cols-6 gap-1.5 min-[400px]:grid-cols-8">
            {EMOJIS.map((em) => (
              <button type="button" key={em} onClick={() => setEmoji(em)} aria-label={`Use ${em}`}
                className={`grid aspect-square place-items-center rounded-xl text-xl transition ${emoji === em ? "bg-pink-soft ring-2 ring-pink" : "hover:bg-surface-2"}`}>
                {em}
              </button>
            ))}
          </div>
        </div>
        <Button type="submit" size="lg" className="w-full" loading={busy}>Create list</Button>
      </form>
    </Sheet>
  );
}

export function ListsPage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [data, setData] = useState<{ lists: ListSummary[]; shared: SharedSummary[] } | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api<{ lists: ListSummary[]; shared: SharedSummary[] }>("/lists").then(setData).catch((e) => toast.error(e.message));
  }, []);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <AppShell>
      <PageFade>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-pink-strong">{greeting}, {user?.displayName.split(" ")[0]}</p>
            <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your lists</h1>
          </div>
          <Button size="lg" onClick={() => setCreating(true)}><Plus className="size-5" /> New list</Button>
        </div>

        {!data ? (
          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-56 rounded-3xl" />)}
          </div>
        ) : data.lists.length === 0 ? (
          <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }}
            className="mt-10 flex flex-col items-center rounded-3xl border border-dashed border-pink/30 bg-surface/70 px-6 py-16 text-center">
            <Fox size={96} />
            <h2 className="mt-5 font-display text-2xl font-semibold">Your fox is waiting for wishes</h2>
            <p className="mt-2 max-w-sm text-muted">Make your first list, then paste links to anything you'd love. Swiftlist fills in the rest.</p>
            <Button size="lg" className="mt-6" onClick={() => setCreating(true)}><Plus className="size-5" /> Make a list</Button>
          </motion.div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.lists.map((l, i) => (
              <ListCard key={l.id} list={l} index={i} to={`/lists/${l.id}`}
                subtitle={`${l.itemCount} ${l.itemCount === 1 ? "item" : "items"} · updated ${timeAgo(l.updatedAt)}`} />
            ))}
          </div>
        )}

        {data && data.shared.length > 0 && (
          <section className="mt-14">
            <h2 className="flex items-center gap-2 font-display text-2xl font-semibold"><Users className="size-5 text-pink" /> Shared with you</h2>
            <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {data.shared.map((l, i) => (
                <ListCard key={l.id} list={l} index={i} to={`/s/${l.token}`} subtitle={`${l.ownerName}'s list · ${l.itemCount} items`} />
              ))}
            </div>
          </section>
        )}
      </PageFade>
      <NewListSheet open={creating} onClose={() => setCreating(false)} onCreated={(l) => { setCreating(false); nav(`/lists/${l.id}`); }} />
    </AppShell>
  );
}
