import { useRef, useState } from "react";
import { workspaceChatKey } from "./workspaceState";

type HideNotice = { phase: "saving" } | { phase: "failed"; message: string };

// Keep the row and its history error available until the local store confirms
// the hide. A failure updates only this row, never a snapshot of the sidebar.
export function useThreadHiding() {
  const pending = useRef(new Set<string>());
  const [notices, setNotices] = useState<Partial<Record<string, HideNotice>>>({});
  async function save(profileId: string, id: string) {
    const key = workspaceChatKey(profileId, id);
    if (pending.current.has(key)) return false;
    pending.current.add(key);
    setNotices(current => ({ ...current, [key]: { phase: "saving" } }));
    try {
      const response = await fetch(`/api/thread-metadata/${encodeURIComponent(id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000), body: JSON.stringify({ profileId, hidden: true, pinned: false })
      });
      const data = await response.json() as { metadata?: { hidden?: boolean }; error?: string };
      if (!response.ok || data.metadata?.hidden !== true) throw new Error(data.error || "Скрытие не подтверждено.");
      setNotices(current => { const next = { ...current }; delete next[key]; return next; });
      return true;
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError" ? "Нет ответа о сохранении." :
        error instanceof Error ? error.message : "Запись отклонена.";
      setNotices(current => ({ ...current, [key]: { phase: "failed", message: `Не удалось скрыть чат: ${reason}` } }));
      return false;
    } finally { pending.current.delete(key); }
  }
  return { notices, save };
}
