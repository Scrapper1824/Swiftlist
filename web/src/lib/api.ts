export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Swiftlist": "1" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data as { error?: string; code?: string };
    throw new ApiError(d.error ?? "Something went wrong.", res.status, d.code);
  }
  return data as T;
}

export type User = { id: string; email: string; displayName: string; isAdmin: boolean; needsTerms: boolean };
export type LegalDetails = { operatorName: string; contactEmail: string; location: string; postalAddress: string; phone: string };
export type LegalInfo = LegalDetails & { version: string; sendsEmail: boolean };
export type List = { id: string; title: string; description: string; emoji: string; createdAt: number; updatedAt: number };
export type ListSummary = List & { itemCount: number; previews: string[] };
export type SharedSummary = ListSummary & { ownerName: string; token: string };
export type Item = {
  id: string; listId: string; url: string | null; title: string; priceCents: number | null; currency: string | null;
  imageUrl: string | null; storeName: string | null; note: string; priority: number; quantity: number;
  position: number; fetchStatus: "pending" | "ok" | "failed"; createdAt: number; updatedAt: number;
  /** Shown struck through next to the price: the store's regular price on a sale, or the price when added. */
  originalPriceCents: number | null;
  /** True when originalPriceCents is the store's regular price (a sale), not an older price. */
  onSale: boolean;
  /** The regular price as stored, for the editor. */
  listPriceCents: number | null;
  priceCheckedAt: number | null;
};
export type Share = { id: string; role: "viewer" | "claimer"; token: string; url: string; createdAt: number };
export type Claim = { userId: string; name: string; quantity: number };
export type Presence = { viewers: string[]; guests: number };
export type UpdateInfo = {
  current: { sha: string | null; shortSha: string | null; date: string | null; branch: string | null };
  upstream: string | null; behind: number; commits: { sha: string; subject: string }[]; checkedAt: number;
  canUpdate: boolean; reason: string | null;
  lastUpdate: { state: "ok" | "failed"; from: string; to: string; error?: string; finishedAt: number } | null;
};
