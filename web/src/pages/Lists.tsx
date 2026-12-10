import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, PageFade, PageHead } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { Button, Empty, Field, Input, Sheet, Textarea } from "../components/ui";
import { api, type List, type ListSummary, type SharedSummary } from "../lib/api";
import { useAuth } from "../lib/auth";
import { timeAgo } from "../lib/format";

export const EMOJIS = ["🎁", "🎂", "🎄", "💍", "👶", "🏠", "🎓", "✈️", "🦊", "💖", "🎮", "📚", "👟", "🧸", "🌸", "⭐"];

function Collage({ previews, emoji }: { previews: string[]; emoji: string }) {
  if (previews.length === 0) {
    return (
      <div className="grid h-full place-items-center bg-fill-hover text-4xl">
        <span className="transition-transform duration-300 group-hover:scale-110">{emoji}</span>
      </div>
    );
  }
  return (
    <div className="grid h-full grid-cols-3 gap-1">
      {[0, 1, 2].map((i) => (
        <div key={i} className={`overflow-hidden rounded-[8px] ${previews[i] ? "photo" : "bg-fill-hover"}`}>
          {previews[i] && (
            <img src={previews[i]} alt="" loading="lazy" className="size-full object-contain p-2 transition-transform duration-500 group-hover:scale-105" />
          )}
        </div>
      ))}
    </div>
  );
}

function ListCard({ list, to, subtitle, index }: { list: ListSummary; to: string; subtitle: string; index: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.03, duration: 0.22 }}>
      <Link to={to}
        className="card group block p-2 transition-colors duration-150 hover:bg-fill-hover">
        <div className="relative h-32 overflow-hidden rounded-ctl"><Collage previews={list.previews} emoji={list.emoji} /></div>
        <div className="flex items-center gap-3 px-2 pb-1.5 pt-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-ctl bg-fill-hover text-lg shadow-[inset_0_0_0_1px_var(--border)]">{list.emoji}</span>
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold">{list.title}</div>
            <div className="text-sm text-faint">{subtitle}</div>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

/** The list icon picker, shared by "New list" and "List settings". */
export function EmojiGrid({ value, onChange }: { value: string; onChange: (e: string) => void }) {
  return (
    <div className="grid grid-cols-8 gap-1">
      {EMOJIS.map((em) => (
        <button type="button" key={em} onClick={() => onChange(em)} aria-label={`Use ${em}`} aria-pressed={value === em}
          className={`grid aspect-square place-items-center rounded-ctl text-lg transition-colors ${value === em ? "bg-fill-active shadow-[inset_0_0_0_1px_var(--accent-line)]" : "hover:bg-fill-hover"}`}>
          {em}
        </button>
      ))}
    </div>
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
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Name"><Input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Birthday 2027" data-autofocus /></Field>
        <Field label="Description" hint="Optional">
          <Textarea rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Sizes, favourite colours, anything that helps" />
        </Field>
        <div>
          <div className="mb-1.5 text-sm font-medium text-muted">Icon</div>
          <EmojiGrid value={emoji} onChange={setEmoji} />
        </div>
        <Button type="submit" size="lg" className="mt-1 w-full" loading={busy}>Create list</Button>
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
        <PageHead eyebrow={`${greeting}, ${user?.displayName.split(" ")[0]}`} title="Your lists"
          actions={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> New list</Button>} />

        {!data ? (
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-[196px] rounded-card" />)}
          </div>
        ) : data.lists.length === 0 ? (
          <motion.div className="mt-6" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
            <Empty mark={<Fox size={34} />} title="Your fox is waiting for wishes"
              action={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> Make a list</Button>}>
              Make your first list, then paste links to anything you'd love. Swiftlist fills in the rest.
            </Empty>
          </motion.div>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.lists.map((l, i) => (
              <ListCard key={l.id} list={l} index={i} to={`/lists/${l.id}`}
                subtitle={`${l.itemCount} ${l.itemCount === 1 ? "item" : "items"} · updated ${timeAgo(l.updatedAt)}`} />
            ))}
          </div>
        )}

        {data && data.shared.length > 0 && (
          <section className="mt-10">
            <h2 className="font-display text-xl font-semibold">Shared with you</h2>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
