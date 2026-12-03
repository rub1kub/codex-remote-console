import { useRef, useState } from "react";

type Notice = { phase: "pending" } | { phase: "failed"; message: string };

export function useThreadDeletions() {
  const pending = useRef(new Map<string, number>());
  const [rows, setRows] = useState<Partial<Record<string, Notice>>>({});

  function begin(id: string, viewId: number) {
    if (pending.current.has(id)) return false;
    pending.current.set(id, viewId);
    setRows(old => ({ ...old, [id]: { phase: "pending" } }));
    return true;
  }
  function settle(threadId: string | undefined, viewId: number | undefined, error?: string) {
    // The WS boundary echoes viewId on both success and failure. Some older
    // responses have only a thread ID, or just an unambiguous rejection.
    const id = threadId ?? (viewId !== undefined ? [...pending.current].find(([, v]) => v === viewId)?.[0]
      : pending.current.size === 1 ? pending.current.keys().next().value : undefined);
    if (!id || !pending.current.has(id) || (viewId !== undefined && pending.current.get(id) !== viewId)) return false;
    pending.current.delete(id);
    setRows(old => {
      const next = { ...old };
      if (error !== undefined) next[id] = { phase: "failed", message: error };
      else delete next[id];
      return next;
    });
    return true;
  }
  function reset() {
    pending.current.clear();
    setRows(old => Object.keys(old).length ? {} : old);
  }
  return { rows, pending, begin, settle, reset };
}
