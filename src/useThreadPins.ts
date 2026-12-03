import { useRef, useState } from "react";

type PinNotice = { phase: "saving" } | { phase: "failed"; message: string };

// Keep one write in flight per chat. The row can still be toggled while it
// saves: only the latest desired value needs to follow the current write.
export function useThreadPins(apply: (id: string, value: boolean) => void) {
  const pending = useRef(new Map<string, { confirmed: boolean; desired: boolean }>());
  const [notices, setNotices] = useState<Partial<Record<string, PinNotice>>>({});

  function notice(id: string, value?: PinNotice) {
    setNotices(current => {
      const next = { ...current };
      if (value) next[id] = value;
      else delete next[id];
      return next;
    });
  }

  async function toggle(id: string, pinned: boolean) {
    const active = pending.current.get(id);
    if (active) {
      active.desired = !active.desired;
      apply(id, active.desired);
      return;
    }
    const entry = { confirmed: pinned, desired: !pinned };
    pending.current.set(id, entry);
    notice(id, { phase: "saving" });
    apply(id, entry.desired);
    try {
      while (entry.desired !== entry.confirmed) {
        const requested = entry.desired;
        try {
          const response = await fetch(`/api/thread-metadata/${encodeURIComponent(id)}`, {
            method: "PATCH", signal: AbortSignal.timeout(15000),
            headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pinned: requested })
          });
          const data = await response.json() as { metadata?: { pinned?: boolean }; error?: string };
          if (!response.ok) throw new Error(data.error || "Запись отклонена.");
          entry.confirmed = data.metadata?.pinned === true;
          if (entry.confirmed !== requested) throw new Error("Сохранённое значение не совпало с запросом.");
        } catch (error) {
          if (entry.desired !== entry.confirmed) {
            apply(id, entry.confirmed);
            const reason = error instanceof Error && error.name === "TimeoutError" ? "Нет ответа о сохранении." :
              error instanceof Error ? error.message : "Запись отклонена.";
            notice(id, { phase: "failed", message: `Не удалось ${requested ? "закрепить" : "открепить"} чат: ${reason}` });
            return;
          }
        }
      }
      notice(id);
    } finally {
      pending.current.delete(id);
    }
  }
  return { notices, toggle };
}
