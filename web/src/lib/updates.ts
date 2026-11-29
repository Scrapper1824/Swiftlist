import { useEffect, useState } from "react";
import { api, type UpdateInfo } from "./api";

let cached: UpdateInfo | null = null;
let inflight: Promise<UpdateInfo | null> | null = null;
const listeners = new Set<(u: UpdateInfo | null) => void>();

export function setCachedUpdate(u: UpdateInfo) {
  cached = u;
  listeners.forEach((l) => l(u));
}

/** For admins: whether a Swiftlist update is waiting (checked once per page load). */
export function useUpdateAvailable(enabled: boolean): boolean {
  const [info, setInfo] = useState<UpdateInfo | null>(cached);
  useEffect(() => {
    if (!enabled) return;
    listeners.add(setInfo);
    if (!cached) {
      inflight ??= api<UpdateInfo>("/admin/update").then((u) => { setCachedUpdate(u); return u; }).catch(() => null);
    }
    return () => void listeners.delete(setInfo);
  }, [enabled]);
  return !!info && info.behind > 0;
}
