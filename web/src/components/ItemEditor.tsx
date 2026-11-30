import { Minus, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, type Item } from "../lib/api";
import { PRIORITIES } from "../lib/format";
import { Button, Field, Input, Sheet, Textarea } from "./ui";

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "NZD", "JPY", "INR", "MXN", "CHF", "SEK", "BRL"];

function toCents(v: string): number | null {
  const s = v.replace(/[^\d.,]/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function ItemEditor({ item, onClose, onSaved, onDeleted }: {
  item: Item | null; onClose: () => void; onSaved: (i: Item) => void; onDeleted: (id: string) => void;
}) {
  const [f, setF] = useState({ title: "", url: "", price: "", listPrice: "", currency: "USD", imageUrl: "", storeName: "", note: "", priority: 2, quantity: 1 });
  const [busy, setBusy] = useState<"save" | "refresh" | "delete" | null>(null);

  useEffect(() => {
    if (!item) return;
    setF({
      title: item.title, url: item.url ?? "", price: item.priceCents != null ? (item.priceCents / 100).toFixed(2) : "",
      listPrice: item.listPriceCents != null ? (item.listPriceCents / 100).toFixed(2) : "",
      currency: item.currency ?? "USD", imageUrl: item.imageUrl ?? "", storeName: item.storeName ?? "", note: item.note,
      priority: item.priority, quantity: item.quantity,
    });
  }, [item?.id, item?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy("save");
    try {
      const r = await api<{ item: Item }>(`/items/${item!.id}`, {
        method: "PATCH",
        body: {
          title: f.title.trim() || "Untitled item", url: f.url.trim() || null, priceCents: toCents(f.price),
          listPriceCents: toCents(f.listPrice),
          currency: f.currency || null, imageUrl: f.imageUrl.trim() || null, storeName: f.storeName.trim() || null,
          note: f.note, priority: f.priority, quantity: f.quantity,
        },
      });
      onSaved(r.item);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function refresh() {
    setBusy("refresh");
    try {
      const r = await api<{ item: Item }>(`/items/${item!.id}/refresh`, { method: "POST", body: {} });
      onSaved(r.item);
      toast.success(r.item.fetchStatus === "ok" ? "Details refreshed." : "The store didn't share its details this time.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("delete");
    try {
      await api(`/items/${item!.id}`, { method: "DELETE" });
      onDeleted(item!.id);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });

  return (
    <Sheet open onClose={onClose} title="Edit item" wide>
      <form onSubmit={save} className="grid gap-5 sm:grid-cols-[180px_1fr]">
        <div className="space-y-3">
          <div className="grid aspect-square place-items-center overflow-hidden rounded-2xl border border-line bg-white">
            {f.imageUrl ? <img src={f.imageUrl} alt="" className="size-full object-contain p-3" referrerPolicy="no-referrer" /> : <span className="text-4xl">🎁</span>}
          </div>
          {item.url && (
            <Button type="button" variant="secondary" size="sm" className="w-full" onClick={refresh} loading={busy === "refresh"}>
              <RefreshCw className="size-3.5" /> Refetch details
            </Button>
          )}
        </div>
        <div className="space-y-4">
          <Field label="Name"><Input value={f.title} onChange={set("title")} maxLength={300} required /></Field>
          <div className="grid grid-cols-[1fr_110px] gap-3">
            <Field label="Price"><Input inputMode="decimal" value={f.price} onChange={set("price")} placeholder="0.00" /></Field>
            <Field label="Currency">
              <select value={f.currency} onChange={set("currency")}
                className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-[15px] outline-none focus:border-pink focus:ring-4 focus:ring-pink/15">
                {[...new Set([f.currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Original price" hint="If it's on sale">
            <Input inputMode="decimal" value={f.listPrice} onChange={set("listPrice")} placeholder="Not on sale" />
          </Field>
          <Field label="Note" hint="Size, colour, anything that helps">
            <Textarea rows={3} maxLength={2000} value={f.note} onChange={set("note")} placeholder="Size M, the pink one please 💖" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
            <div>
              <div className="mb-1.5 text-sm font-medium">How much do you want it?</div>
              <div className="flex gap-1 rounded-full bg-surface-2 p-1">
                {([1, 2, 3] as const).map((p) => (
                  <button type="button" key={p} onClick={() => setF({ ...f, priority: p })}
                    className={`h-9 flex-1 rounded-full px-2 text-sm font-medium transition ${f.priority === p ? "bg-surface text-pink-strong shadow-card" : "text-muted hover:text-ink"}`}>
                    {PRIORITIES[p].label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-sm font-medium">Quantity</div>
              <div className="flex h-10 items-center rounded-full border border-line">
                <button type="button" aria-label="Fewer" className="grid size-10 place-items-center text-muted hover:text-ink"
                  onClick={() => setF({ ...f, quantity: Math.max(1, f.quantity - 1) })}><Minus className="size-4" /></button>
                <span className="w-6 text-center font-medium tabular-nums">{f.quantity}</span>
                <button type="button" aria-label="More" className="grid size-10 place-items-center text-muted hover:text-ink"
                  onClick={() => setF({ ...f, quantity: Math.min(99, f.quantity + 1) })}><Plus className="size-4" /></button>
              </div>
            </div>
          </div>
          <details className="group rounded-2xl border border-line px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-muted group-open:mb-3">Link, store and picture</summary>
            <div className="space-y-3">
              <Field label="Link"><Input type="url" value={f.url} onChange={set("url")} placeholder="https://" /></Field>
              <Field label="Store"><Input value={f.storeName} onChange={set("storeName")} maxLength={60} /></Field>
              <Field label="Picture link"><Input value={f.imageUrl} onChange={set("imageUrl")} placeholder="https://…/image.jpg" /></Field>
            </div>
          </details>
          <div className="flex items-center justify-between gap-3 pt-1">
            <Button type="button" variant="danger" onClick={remove} loading={busy === "delete"}><Trash2 className="size-4" /> Remove</Button>
            <Button type="submit" size="lg" loading={busy === "save"}>Save</Button>
          </div>
        </div>
      </form>
    </Sheet>
  );
}
