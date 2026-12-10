import { AnimatePresence, motion } from "framer-motion";
import { EyeOff, Gift, LogIn } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { AppShell, PageFade } from "../components/AppShell";
import { Fox } from "../components/Fox";
import { ItemCard, ItemSkeletonGrid } from "../components/ItemCard";
import { Button, Empty } from "../components/ui";
import { api, type Claim, type Item, type List, type Presence } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useEventStream } from "../lib/useEventStream";
import { PresenceBadge, SORTS, sortItems, upsert, useNewFlags, type SortKey } from "./ListPage";

type SharedData = {
  list: List; ownerName: string; role: "viewer" | "claimer"; isOwner: boolean; items: Item[];
  claims: Record<string, Claim[]>;
};

export function SharedPage() {
  const { token } = useParams();
  const { user, loading } = useAuth();
  const [data, setData] = useState<SharedData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>("mine");
  const [hideTaken, setHideTaken] = useState(false);
  const [presence, setPresence] = useState<Presence>({ viewers: [], guests: 0 });
  const [newIds, flagNew] = useNewFlags();

  useEffect(() => {
    if (loading) return;
    api<SharedData>(`/shared/${token}`).then(setData).catch((e) => setError(e.message));
  }, [token, loading, user?.id]);

  const live = useEventStream(data ? `/api/shared/${token}/events` : null, {
    "item.created": (i: Item) => {
      setData((d) => (d && !d.items.some((x) => x.id === i.id) ? { ...d, items: [...d.items, i] } : d));
      flagNew(i.id);
      toast(`New wish added: ${i.title || "something new"}`);
    },
    "item.updated": (i: Item) => setData((d) => (d ? { ...d, items: upsert(d.items, i) } : d)),
    "item.deleted": ({ id }: { id: string }) => setData((d) => (d ? { ...d, items: d.items.filter((x) => x.id !== id) } : d)),
    "items.reordered": ({ ids }: { ids: string[] }) =>
      setData((d) => (d ? { ...d, items: d.items.map((x) => ({ ...x, position: ids.indexOf(x.id) === -1 ? x.position : ids.indexOf(x.id) })) } : d)),
    "claims.updated": ({ itemId, claims }: { itemId: string; claims: Claim[] }) =>
      setData((d) => (d ? { ...d, claims: { ...d.claims, [itemId]: claims } } : d)),
    "list.updated": (l: List) => setData((d) => (d ? { ...d, list: l } : d)),
    "list.deleted": () => setError("This list was deleted."),
    "share.revoked": ({ token: t }: { token: string }) => t === token && setError("This share link was turned off."),
    presence: setPresence,
  });

  const items = useMemo(() => {
    if (!data) return [];
    let xs = sortItems(data.items, sort);
    if (hideTaken) {
      xs = xs.filter((i) => {
        const c = data.claims[i.id] ?? [];
        return c.reduce((n, x) => n + x.quantity, 0) < i.quantity || c.some((x) => x.userId === user?.id);
      });
    }
    return xs;
  }, [data, sort, hideTaken, user?.id]);

  async function claim(item: Item, on: boolean) {
    try {
      const r = await api<{ itemId: string; claims: Claim[] }>(`/shared/${token}/items/${item.id}/claim`, {
        method: on ? "POST" : "DELETE", body: on ? { quantity: 1 } : undefined,
      });
      setData((d) => (d ? { ...d, claims: { ...d.claims, [r.itemId]: r.claims } } : d));
      if (on) toast.success("Marked as yours. Your secret is safe with the fox.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  if (error) {
    return (
      <AppShell>
        <div className="mx-auto mt-6 max-w-md">
          <Empty mark={<Fox size={34} />} title="Hmm, this list is hiding"
            action={<Link to="/"><Button variant="secondary">Go to Swiftlist</Button></Link>}>
            {error}
          </Empty>
        </div>
      </AppShell>
    );
  }
  if (!data) return <AppShell><div className="skeleton mb-6 h-20 rounded-card" /><ItemSkeletonGrid /></AppShell>;

  const canClaim = data.role === "claimer" && !data.isOwner;
  const here = `/s/${token}`;

  return (
    <AppShell>
      <PageFade>
        <div className="flex items-center gap-3 sm:gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-card bg-fill-hover text-2xl shadow-[inset_0_0_0_1px_var(--border)] sm:size-14 sm:text-3xl">{data.list.emoji}</span>
          <div className="min-w-0">
            <p className="text-sm text-muted">{data.ownerName}'s wishlist</p>
            <h1 className="line-clamp-2 break-words font-display text-2xl font-semibold leading-tight sm:truncate sm:text-3xl">{data.list.title}</h1>
            <div className="mt-1"><PresenceBadge presence={presence} live={live} /></div>
          </div>
        </div>
        {data.list.description && <p className="mt-3 max-w-2xl leading-relaxed text-muted">{data.list.description}</p>}

        {data.isOwner && (
          <div className="card mt-5 flex items-center gap-3 p-3.5 text-sm text-muted">
            <EyeOff className="size-4 shrink-0 text-accent" />
            This is how your family sees the list. Who's buying what stays hidden from you.
          </div>
        )}
        {canClaim && !user && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
            className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-3.5 pl-4">
            <div className="flex items-center gap-3 text-sm text-muted">
              <Gift className="size-4 shrink-0 text-accent" />
              <span>Sign in to mark gifts you're buying, so nobody doubles up. {data.ownerName} won't see it.</span>
            </div>
            <Link to={`/login?next=${encodeURIComponent(here)}`}><Button size="sm"><LogIn className="size-4" /> Sign in</Button></Link>
          </motion.div>
        )}

        {data.items.length > 0 && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <div className="segmented no-scrollbar max-w-full overflow-x-auto">
              {SORTS.map(([k, label]) => (
                <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)} className="segment">
                  {sort === k && <motion.span layoutId="shared-sort" className="segment-thumb" transition={{ duration: 0.18 }} />}
                  <span className="relative">{k === "mine" ? `${data.ownerName.split(" ")[0]}'s order` : label}</span>
                </button>
              ))}
            </div>
            {!data.isOwner && (
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted transition-colors hover:text-ink">
                <input type="checkbox" checked={hideTaken} onChange={(e) => setHideTaken(e.target.checked)} className="size-4 accent-[var(--accent)]" />
                Hide taken gifts
              </label>
            )}
          </div>
        )}

        <div className="mt-4">
          {data.items.length === 0 ? (
            <Empty mark={<Fox size={34} perk />} title="No wishes yet">
              Keep this page open. New items appear here the moment {data.ownerName} adds them.
            </Empty>
          ) : (
            <motion.div layout className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence mode="popLayout">
                {items.map((item) => (
                  <ItemCard key={item.id} item={item} isNew={newIds.has(item.id)}
                    claims={data.isOwner ? undefined : data.claims[item.id] ?? []} meId={user?.id}
                    canClaim={canClaim && !!user} onClaim={() => claim(item, true)} onUnclaim={() => claim(item, false)} />
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </div>
      </PageFade>
    </AppShell>
  );
}
