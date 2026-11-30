import { AnimatePresence, motion, Reorder } from "framer-motion";
import { ArrowLeft, Download, GripVertical, Link2, MoreHorizontal, Plus, Share2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, PageFade } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { ItemCard, ItemSkeletonGrid } from "../components/ItemCard";
import { ImportSheet } from "../components/ImportSheet";
import { ItemEditor } from "../components/ItemEditor";
import { ShareSheet } from "../components/ShareSheet";
import { Button, Field, Input, Sheet, Textarea } from "../components/ui";
import { api, type Item, type List, type Presence } from "../lib/api";
import { formatPrice } from "../lib/format";
import { useEventStream } from "../lib/useEventStream";
import { EMOJIS } from "./Lists";

export type SortKey = "mine" | "priority" | "price-asc" | "price-desc" | "newest";
export const SORTS: [SortKey, string][] = [
  ["mine", "My order"], ["priority", "Priority"], ["price-asc", "Price: low to high"], ["price-desc", "Price: high to low"], ["newest", "Newest"],
];

export function sortItems(items: Item[], sort: SortKey): Item[] {
  const copy = [...items];
  const price = (i: Item) => i.priceCents ?? Number.POSITIVE_INFINITY;
  switch (sort) {
    case "priority": return copy.sort((a, b) => a.priority - b.priority || a.position - b.position);
    case "price-asc": return copy.sort((a, b) => price(a) - price(b));
    case "price-desc": return copy.sort((a, b) => (b.priceCents ?? -1) - (a.priceCents ?? -1));
    case "newest": return copy.sort((a, b) => b.createdAt - a.createdAt);
    default: return copy.sort((a, b) => a.position - b.position);
  }
}

export function useNewFlags() {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const flag = useCallback((id: string) => {
    setIds((s) => new Set(s).add(id));
    setTimeout(() => setIds((s) => { const n = new Set(s); n.delete(id); return n; }), 8000);
  }, []);
  return [ids, flag] as const;
}

export function upsert(items: Item[], item: Item) {
  const i = items.findIndex((x) => x.id === item.id);
  if (i === -1) return [...items, item];
  const next = [...items];
  next[i] = item;
  return next;
}

function normalizeInput(raw: string): { url?: string; title?: string } {
  const v = raw.trim();
  if (/^https?:\/\//i.test(v)) return { url: v };
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(v) && !/\s/.test(v)) return { url: `https://${v}` };
  return { title: v };
}

function AddItemBar({ listId, onAdded }: { listId: string; onAdded: (i: Item) => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const parsed = normalizeInput(value);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    try {
      const r = await api<{ item: Item }>(`/lists/${listId}/items`, { body: parsed });
      onAdded(r.item);
      setValue("");
      inputRef.current?.focus();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}
      className="group relative flex items-center gap-2 rounded-full border border-line bg-surface p-1.5 pl-5 shadow-card transition focus-within:border-pink focus-within:ring-4 focus-within:ring-pink/15">
      <Link2 className="size-5 shrink-0 text-pink" />
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (/^https?:\/\//i.test(text.trim()) && !value) {
            e.preventDefault();
            setValue(text.trim());
            setTimeout(() => inputRef.current?.form?.requestSubmit(), 0);
          }
        }}
        placeholder="Paste a link or name a wish…"
        className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted/70"
        aria-label="Product link or item name"
      />
      <Button type="submit" size="lg" loading={busy} disabled={!value.trim()} className="shrink-0">
        <Plus className="size-5" /><span className="hidden sm:inline">{parsed.title ? "Add item" : "Add"}</span>
      </Button>
    </form>
  );
}

function EditListSheet({ list, open, onClose, onSaved, onDeleted }: {
  list: List; open: boolean; onClose: () => void; onSaved: (l: List) => void; onDeleted: () => void;
}) {
  const [f, setF] = useState({ title: list.title, description: list.description, emoji: list.emoji });
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (open) { setF({ title: list.title, description: list.description, emoji: list.emoji }); setConfirm(false); } }, [open, list]);
  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ list: List }>(`/lists/${list.id}`, { method: "PATCH", body: f });
      onSaved(r.list);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }
  async function remove() {
    if (!confirm) return setConfirm(true);
    await api(`/lists/${list.id}`, { method: "DELETE" });
    onDeleted();
  }
  return (
    <Sheet open={open} onClose={onClose} title="List settings">
      <form onSubmit={save} className="space-y-4">
        <Field label="Name"><Input required maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Description" hint="Optional"><Textarea rows={2} maxLength={500} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid grid-cols-6 gap-1.5 min-[400px]:grid-cols-8">
          {EMOJIS.map((em) => (
            <button type="button" key={em} onClick={() => setF({ ...f, emoji: em })}
              className={`grid aspect-square place-items-center rounded-xl text-xl transition ${f.emoji === em ? "bg-pink-soft ring-2 ring-pink" : "hover:bg-surface-2"}`}>{em}</button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 pt-2">
          <Button type="button" variant="danger" onClick={remove}><Trash2 className="size-4" /> {confirm ? "Tap again to delete" : "Delete list"}</Button>
          <Button type="submit" size="lg">Save</Button>
        </div>
      </form>
    </Sheet>
  );
}

export function PresenceBadge({ presence, live }: { presence: Presence; live: boolean }) {
  const names = presence.viewers;
  const total = names.length + presence.guests;
  return (
    <div className="flex items-center gap-2 text-sm text-muted">
      <span className="relative flex size-2.5">
        {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-pink opacity-60" />}
        <span className={`relative inline-flex size-2.5 rounded-full ${live ? "bg-pink" : "bg-line"}`} />
      </span>
      <AnimatePresence mode="wait">
        <motion.span key={total} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}>
          {!live ? "Reconnecting…" : total === 0 ? "Live" :
            names.length ? `${names.slice(0, 2).join(" and ")}${names.length > 2 ? ` +${names.length - 2}` : ""} ${total === 1 ? "is" : "are"} viewing` :
            `${presence.guests} ${presence.guests === 1 ? "guest is" : "guests are"} viewing`}
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

export function ListPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [list, setList] = useState<List | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const retryItem = useCallback((item: Item) => {
    setItems((xs) => (xs ? upsert(xs, { ...item, fetchStatus: "pending" }) : xs));
    api<{ item: Item }>(`/items/${item.id}/refresh`, { method: "POST", body: {} })
      .then((r) => {
        setItems((xs) => (xs ? upsert(xs, r.item) : xs));
        if (r.item.fetchStatus === "ok") toast.success("Details filled in.");
        else toast.error("The store still isn't sharing its details. You can add them by hand.");
      })
      .catch((err) => {
        setItems((xs) => (xs ? upsert(xs, item) : xs));
        toast.error((err as Error).message);
      });
  }, []);
  const [editing, setEditing] = useState<Item | null>(null);
  const [sharing, setSharing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sort, setSort] = useState<SortKey>("mine");
  const [reordering, setReordering] = useState(false);
  const [presence, setPresence] = useState<Presence>({ viewers: [], guests: 0 });
  const [newIds, flagNew] = useNewFlags();

  useEffect(() => {
    api<{ list: List; items: Item[] }>(`/lists/${id}`)
      .then((r) => { setList(r.list); setItems(r.items); })
      .catch((e) => { toast.error(e.message); nav("/lists", { replace: true }); });
  }, [id, nav]);

  const live = useEventStream(list ? `/api/lists/${id}/events` : null, {
    "item.created": (i: Item) => setItems((xs) => {
      if (xs?.some((x) => x.id === i.id)) return xs;
      flagNew(i.id);
      return [...(xs ?? []), i];
    }),
    "item.updated": (i: Item) => {
      setItems((xs) => (xs ? upsert(xs, i) : xs));
      setEditing((e) => (e?.id === i.id ? i : e));
    },
    "item.deleted": ({ id: gone }: { id: string }) => setItems((xs) => xs?.filter((x) => x.id !== gone) ?? xs),
    "items.reordered": ({ ids }: { ids: string[] }) =>
      setItems((xs) => xs?.map((x) => ({ ...x, position: ids.indexOf(x.id) === -1 ? x.position : ids.indexOf(x.id) })) ?? xs),
    "list.updated": (l: List) => setList(l),
    "list.deleted": () => nav("/lists", { replace: true }),
    presence: setPresence,
  });

  const sorted = useMemo(() => sortItems(items ?? [], sort), [items, sort]);
  const total = useMemo(() => {
    const cur = items?.find((i) => i.currency)?.currency ?? "USD";
    const sum = items?.filter((i) => i.currency === cur || !i.currency).reduce((n, i) => n + (i.priceCents ?? 0) * i.quantity, 0) ?? 0;
    return sum > 0 ? formatPrice(sum, cur) : null;
  }, [items]);

  async function saveOrder(next: Item[]) {
    setItems(next.map((x, i) => ({ ...x, position: i })));
    try {
      await api(`/lists/${id}/reorder`, { body: { ids: next.map((x) => x.id) } });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  if (!list || !items) {
    return <AppShell><div className="skeleton mb-8 h-24 rounded-3xl" /><ItemSkeletonGrid /></AppShell>;
  }

  return (
    <AppShell right={<Button variant="secondary" onClick={() => setSharing(true)}><Share2 className="size-4" /> Share</Button>}>
      <PageFade>
        <Link to="/lists" className="-my-2 inline-flex items-center gap-1 py-2 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" /> All lists</Link>
        <div className="mt-3 flex items-start justify-between gap-2 sm:gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <motion.span layoutId={`emoji-${list.id}`} className="grid size-14 shrink-0 place-items-center rounded-3xl bg-gradient-to-br from-pink-soft to-fox-soft text-3xl shadow-card sm:size-16 sm:text-4xl">
              {list.emoji}
            </motion.span>
            <div className="min-w-0">
              <h1 className="line-clamp-2 break-words font-display text-2xl font-semibold leading-tight tracking-tight sm:truncate sm:text-4xl">{list.title}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-sm text-muted">{items.length} {items.length === 1 ? "item" : "items"}{total ? ` · about ${total}` : ""}</span>
                <PresenceBadge presence={presence} live={live} />
              </div>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="ghost" className="-mr-2 size-11 px-0 sm:mr-0" onClick={() => setSettings(true)} aria-label="List settings"><MoreHorizontal className="size-5" /></Button>
          </div>
        </div>
        {list.description && <p className="mt-4 max-w-2xl text-muted">{list.description}</p>}

        <div className="mt-8"><AddItemBar listId={list.id} onAdded={(i) => setItems((xs) => (xs?.some((x) => x.id === i.id) ? xs : [...(xs ?? []), i]))} /></div>
        <div className="mt-2 flex justify-end">
          <Button variant="ghost" size="sm" onClick={() => setImporting(true)}><Download className="size-4" /> Import from Amazon</Button>
        </div>

        {items.length > 0 && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <div className="no-scrollbar -mx-1 flex max-w-full gap-1 overflow-x-auto rounded-full bg-surface-2 p-1 text-sm sm:mx-0">
              {SORTS.map(([k, label]) => (
                <button key={k} onClick={() => { setSort(k); setReordering(false); }}
                  className={`relative h-9 shrink-0 rounded-full px-3.5 font-medium transition ${sort === k ? "text-ink" : "text-muted hover:text-ink"}`}>
                  {sort === k && <motion.span layoutId="sort-pill" className="absolute inset-0 rounded-full bg-surface shadow-card" />}
                  <span className="relative">{label}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              {sort === "mine" && items.length > 1 && (
                <Button variant={reordering ? "primary" : "ghost"} size="sm" onClick={() => setReordering((r) => !r)}>
                  <GripVertical className="size-4" /> {reordering ? "Done" : "Reorder"}
                </Button>
              )}
            </div>
          </div>
        )}

        <div className="mt-6">
          {items.length === 0 ? (
            <div className="flex flex-col items-center rounded-3xl border border-dashed border-pink/30 bg-surface/70 px-6 py-16 text-center">
              <Fox size={88} />
              <h2 className="mt-4 font-display text-2xl font-semibold">Nothing here yet</h2>
              <p className="mt-2 max-w-sm text-muted">Copy a link from any store and paste it above. The fox will fetch the name, price and picture for you.</p>
              <Button variant="secondary" className="mt-5" onClick={() => setImporting(true)}><Download className="size-4" /> Import an Amazon wish list</Button>
            </div>
          ) : reordering ? (
            <Reorder.Group axis="y" values={sorted} onReorder={(next) => setItems(next.map((x, i) => ({ ...x, position: i })))} className="mx-auto max-w-2xl space-y-2">
              {sorted.map((item) => (
                <Reorder.Item key={item.id} value={item} onDragEnd={() => saveOrder(sortItems(items, "mine"))}
                  className="flex cursor-grab items-center gap-3 rounded-2xl border border-line bg-surface p-2 pr-4 shadow-card active:cursor-grabbing">
                  <GripVertical className="size-5 shrink-0 text-muted" />
                  <div className="size-12 shrink-0 overflow-hidden rounded-xl bg-white">
                    {item.imageUrl && <img src={item.imageUrl} alt="" className="size-full object-contain p-1" draggable={false} />}
                  </div>
                  <span className="min-w-0 flex-1 truncate font-medium">{item.title}</span>
                  <span className="text-sm text-muted">{formatPrice(item.priceCents, item.currency)}</span>
                </Reorder.Item>
              ))}
            </Reorder.Group>
          ) : (
            <motion.div layout className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence mode="popLayout">
                {sorted.map((item) => (
                  <ItemCard key={item.id} item={item} isNew={newIds.has(item.id)} onEdit={() => setEditing(item)}
                    onRetry={() => retryItem(item)} />
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </div>
      </PageFade>

      <ItemEditor item={editing} onClose={() => setEditing(null)}
        onSaved={(i) => setItems((xs) => (xs ? upsert(xs, i) : xs))}
        onDeleted={(gone) => setItems((xs) => xs?.filter((x) => x.id !== gone) ?? xs)} />
      <ImportSheet listId={list.id} open={importing} onClose={() => setImporting(false)}
        onImported={(added) => {
          setSort("mine");
          setItems((xs) => {
            const have = new Set(xs?.map((x) => x.id));
            return [...(xs ?? []), ...added.filter((a) => !have.has(a.id))];
          });
        }} />
      <ShareSheet listId={list.id} listTitle={list.title} open={sharing} onClose={() => setSharing(false)} />
      <EditListSheet list={list} open={settings} onClose={() => setSettings(false)} onSaved={setList}
        onDeleted={() => { toast("List deleted."); nav("/lists", { replace: true }); }} />
    </AppShell>
  );
}
