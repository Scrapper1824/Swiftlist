import { useEffect, useRef, useState } from "react";

type Handlers = Record<string, (data: any) => void>;

/** Subscribes to a Server-Sent Events stream; reconnects automatically. Returns whether it's connected. */
export function useEventStream(url: string | null, handlers: Handlers) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!url) return;
    const es = new EventSource(url, { withCredentials: true });
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    const events = Object.keys(ref.current);
    const listeners = events.map((name) => {
      const fn = (e: MessageEvent) => ref.current[name]?.(JSON.parse(e.data));
      es.addEventListener(name, fn);
      return [name, fn] as const;
    });
    return () => {
      listeners.forEach(([n, fn]) => es.removeEventListener(n, fn));
      es.close();
      setLive(false);
    };
  }, [url]);

  return live;
}
