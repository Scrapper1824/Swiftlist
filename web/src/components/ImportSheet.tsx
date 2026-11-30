import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Check, FileUp, ShoppingBag, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, ApiError, type Item } from "../lib/api";
import { formatPrice } from "../lib/format";
import { Fox } from "./Fox";
import { Button, Field, Input, Sheet } from "./ui";

type Found = {
  key: string; title: string; url: string | null; priceCents: number | null; currency: string | null;
  imageUrl: string | null; note: string; quantity: number; alreadyOnList: boolean;
};
type Preview = { listName: string | null; partial: boolean; items: Found[] };

export function ImportSheet({ listId, open, onClose, onImported }: {
  listId: string; open: boolean; onClose: () => void; onImported: (items: Item[]) => void;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; blocked: boolean } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [keepNotes, setKeepNotes] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) { setUrl(""); setError(null); setPreview(null); setBusy(false); }
  }, [open]);

  async function load(body: { url?: string; html?: string }) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<Preview>(`/lists/${listId}/import/amazon/preview`, { body });
      setPreview(r);
      setPicked(new Set(r.items.filter((i) => !i.alreadyOnList).map((i) => i.key)));
    } catch (e) {
      const blocked = e instanceof ApiError && (e.code === "blocked" || e.code === "empty" || e.status >= 500);
      setError({ message: (e as Error).message, blocked });
    } finally {
      setBusy(false);
    }
  }

  function submitUrl(e: FormEvent) {
    e.preventDefault();
    if (url.trim()) void load({ url: url.trim() });
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 15_000_000) return setError({ message: "That file is too big. Save the page as \"Webpage, Complete\" and try again.", blocked: true });
    void load({ html: await file.text() });
    if (fileRef.current) fileRef.current.value = "";
  }

  const chosen = useMemo(() => preview?.items.filter((i) => picked.has(i.key)) ?? [], [preview, picked]);
  const allPicked = !!preview && chosen.length === preview.items.length;

  function toggle(key: string) {
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
  }

  async function doImport() {
    if (!chosen.length) return;
    setBusy(true);
    try {
      const r = await api<{ items: Item[] }>(`/lists/${listId}/import`, {
        body: {
          storeName: "Amazon",
          items: chosen.map((i) => ({
            title: i.title, url: i.url, priceCents: i.priceCents, currency: i.currency, imageUrl: i.imageUrl,
            note: keepNotes ? i.note : "", quantity: i.quantity,
          })),
        },
      });
      onImported(r.items);
      toast.success(`Added ${r.items.length} ${r.items.length === 1 ? "item" : "items"} from Amazon.`);
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const hasNotes = preview?.items.some((i) => i.note) ?? false;

  return (
    <Sheet open={open} onClose={onClose} title={preview ? "Pick what to import" : "Import from Amazon"} wide={!!preview}>
      <input ref={fileRef} type="file" accept=".html,.htm,text/html" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      <AnimatePresence mode="wait" initial={false}>
        {!preview ? (
          <motion.div key="link" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18 }}>
            <div className="mb-5 flex items-center gap-3 rounded-2xl bg-pink-soft/60 p-3 text-sm">
              <Fox size={40} />
              <p>Paste a link to a public Amazon wish list. You'll pick which items to bring over. They become normal items you can edit, and nothing stays linked to Amazon.</p>
            </div>
            <form onSubmit={submitUrl} className="space-y-4">
              <Field label="Wish list link" hint="On Amazon: your list > Send list to others > Copy link">
                <Input data-autofocus inputMode="url" placeholder="https://www.amazon.com/hz/wishlist/ls/…" value={url}
                  onChange={(e) => setUrl(e.target.value)} maxLength={2000} />
              </Field>
              {error && (
                <div className="flex gap-2.5 rounded-2xl border border-fox/30 bg-fox-soft/50 p-3 text-sm" role="alert">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-fox" />
                  <div>
                    <p>{error.message}</p>
                    {error.blocked && (
                      <p className="mt-2 text-muted">
                        Plan B: open the list in your browser, scroll all the way to the bottom so every item loads, press Ctrl+S (⌘S on a Mac),
                        save as "Webpage, Complete", then upload that .html file here.
                      </p>
                    )}
                  </div>
                </div>
              )}
              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
                <Button type="button" variant="ghost" onClick={() => fileRef.current?.click()} disabled={busy}>
                  <FileUp className="size-4" /> Upload a saved page
                </Button>
                <Button type="submit" size="lg" loading={busy} disabled={!url.trim()}>
                  <ShoppingBag className="size-5" /> Find items
                </Button>
              </div>
            </form>
          </motion.div>
        ) : (
          <motion.div key="pick" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={{ duration: 0.18 }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted">
                Found <b className="text-ink">{preview.items.length}</b> {preview.items.length === 1 ? "item" : "items"}
                {preview.listName ? <> on <b className="text-ink">{preview.listName}</b></> : null}
              </p>
              <Button variant="ghost" size="sm" onClick={() => setPicked(allPicked ? new Set() : new Set(preview.items.map((i) => i.key)))}>
                {allPicked ? "Select none" : "Select all"}
              </Button>
            </div>
            {preview.partial && (
              <p className="mt-2 flex gap-2 rounded-xl bg-fox-soft/50 p-2.5 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-fox" />
                Amazon stopped answering part-way, so this might not be the whole list. You can import these and run the import again later; items already on your list are skipped by default.
              </p>
            )}
            <ul className="-mx-1 mt-3 max-h-[52dvh] space-y-1.5 overflow-y-auto px-1 py-1">
              {preview.items.map((i) => {
                const on = picked.has(i.key);
                return (
                  <li key={i.key}>
                    <button type="button" onClick={() => toggle(i.key)} aria-pressed={on}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-2 pr-3 text-left transition ${on ? "border-pink/50 bg-pink-soft/30" : "border-line hover:bg-surface-2"}`}>
                      <span className={`grid size-5 shrink-0 place-items-center rounded-md border transition ${on ? "border-pink bg-pink text-white" : "border-line bg-surface"}`}>
                        {on && <Check className="size-3.5" strokeWidth={3} />}
                      </span>
                      <span className="size-14 shrink-0 overflow-hidden rounded-xl bg-white">
                        {i.imageUrl && <img src={i.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain p-1" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-medium leading-snug">{i.title}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                          {formatPrice(i.priceCents, i.currency) ?? "No price"}
                          {i.quantity > 1 && <span>· wants {i.quantity}</span>}
                          {i.alreadyOnList && <span className="text-pink-strong">· Already on this list</span>}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {hasNotes && (
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--pink)]" checked={keepNotes} onChange={(e) => setKeepNotes(e.target.checked)} />
                Keep the comments from Amazon as item notes
              </label>
            )}
            <div className="mt-4 flex items-center justify-between gap-3">
              <Button variant="ghost" onClick={() => setPreview(null)} disabled={busy}><ArrowLeft className="size-4" /> Back</Button>
              <Button size="lg" loading={busy} disabled={!chosen.length} onClick={doImport}>
                Import {chosen.length || ""} {chosen.length === 1 ? "item" : "items"}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Sheet>
  );
}
