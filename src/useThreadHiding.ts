import { useRef, useState } from "react";
import { workspaceChatKey } from "./workspaceState";

export type ThreadVisibilityNotice = { action: "hide" | "restore" } &
  ({ phase: "saving" } | { phase: "failed"; message: string });

// Keep the row and its history error available until the local store confirms
// the change. A failure updates only this row, never a snapshot of the sidebar.
export function useThreadHiding() {
  const pending = useRef(new Set<string>());
  const [notices, setNotices] = useState<Partial<Record<string, ThreadVisibilityNotice>>>({});
  async function save(profileId: string, id: string, hidden: boolean) {
    const key = workspaceChatKey(profileId, id);
    if (pending.current.has(key)) return false;
    pending.current.add(key);
    const action = hidden ? "hide" : "restore";
    setNotices(current => ({ ...current, [key]: { phase: "saving", action } }));
    try {
      const response = await fetch(`/api/thread-metadata/${encodeURIComponent(id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(hidden ? { profileId, hidden, pinned: false } : { profileId, hidden })
      });
      const data = await response.json() as { metadata?: { hidden?: boolean }; error?: string };
      if (!response.ok || !data.metadata || (data.metadata.hidden === true) !== hidden) {
        throw new Error(data.error || (hidden ? "Скрытие не подтверждено." : "Возврат не подтверждён."));
      }
      setNotices(current => { const next = { ...current }; delete next[key]; return next; });
      return true;
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError" ? "Нет ответа о сохранении." :
        error instanceof Error ? error.message : "Запись отклонена.";
      setNotices(current => ({ ...current, [key]: {
        phase: "failed", action, message: `Не удалось ${hidden ? "скрыть" : "вернуть"} чат: ${reason}`
      } }));
      return false;
    } finally { pending.current.delete(key); }
  }
  return { notices, save };
}
