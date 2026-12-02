import { useRef, useState } from "react";

type Row = { phase: "pending" | "done" | "failed"; label: string };
type Request = { viewId: number; threadId: string };

// One app-server connection runs one turn at a time. Keep the synchronous
// reservation until a correlated rejection or the matching terminal turn.
export function useChatCompaction() {
  const pending = useRef<Request | null>(null), sequence = useRef(0);
  const [rows, setRows] = useState<Record<string, Row>>({});
  function begin(threadId: string) {
    if (pending.current) return null;
    const request = { threadId, viewId: ++sequence.current };
    pending.current = request;
    setRows(old => ({ ...old, [threadId]: { phase: "pending", label: "Сжимаю контекст…" } }));
    return request;
  }
  function finish(threadId: string | undefined, row: Row) {
    if (!threadId || pending.current?.threadId !== threadId) return false;
    pending.current = null;
    setRows(old => ({ ...old, [threadId]: row }));
    return true;
  }
  function reject(viewId: number | undefined, reason: string) {
    const req = pending.current;
    return !!req && req.viewId === viewId && finish(req.threadId, { phase: "failed", label: "Не удалось сжать: " + reason });
  }
  function reset() { pending.current = null; setRows(old => Object.keys(old).length ? {} : old); }
  return { rows, pending, begin, finish, reject, reset };
}
