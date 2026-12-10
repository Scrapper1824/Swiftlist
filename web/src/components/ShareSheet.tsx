import { Check, Copy, Eye, Gift, Link2Off, Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type Share } from "../lib/api";
import { Button, Pill, Sheet } from "./ui";

const ROLES = {
  claimer: { icon: Gift, title: "Family link", body: "They see your list live and can secretly mark what they're buying. You won't see who got what." },
  viewer: { icon: Eye, title: "View-only link", body: "They see your list and updates live, but can't claim anything." },
} as const;

export function ShareSheet({ listId, listTitle, open, onClose }: { listId: string; listTitle: string; open: boolean; onClose: () => void }) {
  const [shares, setShares] = useState<Share[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (open) api<{ shares: Share[] }>(`/lists/${listId}/shares`).then((r) => setShares(r.shares)).catch((e) => toast.error(e.message));
  }, [open, listId]);

  async function create(role: Share["role"]) {
    setBusy(role);
    try {
      const r = await api<{ share: Share }>(`/lists/${listId}/shares`, { body: { role } });
      setShares((s) => [...(s ?? []).filter((x) => x.id !== r.share.id), r.share]);
      await copy(r.share);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function copy(s: Share) {
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (nav.share && matchMedia("(pointer: coarse)").matches) {
      try {
        await nav.share({ title: listTitle, text: `My Swiftlist: ${listTitle}`, url: s.url });
        return;
      } catch { /* fall back to copy */ }
    }
    await navigator.clipboard.writeText(s.url);
    setCopied(s.id);
    toast.success("Link copied. Send it to your family!");
    setTimeout(() => setCopied(null), 2000);
  }

  async function revoke(s: Share) {
    setBusy(s.id);
    try {
      await api(`/shares/${s.id}`, { method: "DELETE" });
      setShares((x) => x?.filter((y) => y.id !== s.id) ?? null);
      toast("Link turned off. Anyone with it can't open your list now.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Share this list">
      <p className="mb-4 leading-relaxed text-muted">
        Anyone with a link can open <b className="font-semibold text-ink">{listTitle}</b>. New items show up for them instantly.
      </p>
      <div className="space-y-2.5">
        {(["claimer", "viewer"] as const).map((role) => {
          const s = shares?.find((x) => x.role === role);
          const R = ROLES[role];
          return (
            <div key={role} className="card p-4">
              <div className="flex items-start gap-3">
                <span className={`grid size-9 shrink-0 place-items-center rounded-ctl shadow-[inset_0_0_0_1px_var(--border)] ${s ? "bg-accent-soft text-accent" : "bg-fill-hover text-muted"}`}><R.icon className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-semibold">{R.title}{role === "claimer" && <Pill tone="accent">Recommended</Pill>}</div>
                  <p className="mt-0.5 text-sm text-muted">{R.body}</p>
                  {s && <code className="mt-2.5 block truncate rounded-chip bg-well px-2 py-1 font-mono text-xs text-muted shadow-[inset_0_0_0_1px_var(--border)]">{s.url}</code>}
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                {s ? (
                  <>
                    <Button size="sm" onClick={() => copy(s)} className="flex-1">
                      {copied === s.id ? <Check className="size-4" /> : <Copy className="size-4" />} {copied === s.id ? "Copied" : "Copy link"}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => revoke(s)} loading={busy === s.id}><Link2Off className="size-4" /> Turn off</Button>
                  </>
                ) : (
                  <Button size="sm" variant={role === "claimer" ? "primary" : "secondary"} className="flex-1" onClick={() => create(role)}
                    loading={busy === role} disabled={!shares}>
                    <Share2 className="size-4" /> Create link
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
