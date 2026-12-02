import { useCallback, useLayoutEffect, useRef, useState } from "react";

type Inspection<T> = { owner: string; caption: string; loading: boolean; result?: T; error?: string };

// Unlike submitted commands, these reads serve only the currently open panel.
export function useProjectInspection<T>(owner: string) {
  const [snapshot, setSnapshot] = useState<Inspection<T> | null>(null);
  const request = useRef<AbortController | null>(null);
  const close = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setSnapshot(null);
  }, []);
  useLayoutEffect(() => {
    setSnapshot(null);
    return () => { request.current?.abort(); };
  }, [owner]);

  async function load(read: (signal: AbortSignal) => Promise<T>, fallback: string, caption = "") {
    if (!owner) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSnapshot({ owner, caption, loading: true });
    try {
      const result = await read(controller.signal);
      if (!controller.signal.aborted) setSnapshot({ owner, caption, loading: false, result });
    } catch (failure) {
      if (!controller.signal.aborted) setSnapshot({ owner, caption, loading: false,
        error: failure instanceof Error ? failure.message : fallback });
    }
    // Keep the signal until dismissal: the MCP native status request can
    // outlive its primary HTTP read.
  }
  const current = snapshot?.owner === owner ? snapshot : null;
  return { ...current, open: Boolean(current), load, close };
}
