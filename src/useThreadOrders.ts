import { useRef, useState } from "react";
import type { OrderChange, ThreadOrder } from "../server/threadOrder";

type Phase = "saving" | "failed";

export function useThreadOrders() {
  const [orders, setOrders] = useState<Record<string, ThreadOrder> | null>(null);
  const [phases, setPhases] = useState<Partial<Record<string, Phase>>>({});
  const pending = useRef(new Map<string, symbol>());
  function phase(profileId: string, value?: Phase) {
    setPhases(current => {
      const next = { ...current };
      if (value) next[profileId] = value;
      else delete next[profileId];
      return next;
    });
  }
  async function save(profileId: string, change: OrderChange) {
    if (pending.current.has(profileId)) return false;
    const request = Symbol();
    pending.current.set(profileId, request);
    phase(profileId, "saving");
    try {
      const response = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/thread-order`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change)
      });
      if (!response.ok) throw new Error();
      const { order } = await response.json() as { order: ThreadOrder };
      if (pending.current.get(profileId) !== request) return false;
      setOrders(current => ({ ...current, [profileId]: order }));
      phase(profileId);
      return true;
    } catch {
      if (pending.current.get(profileId) === request) phase(profileId, "failed");
      return false;
    } finally {
      if (pending.current.get(profileId) === request) pending.current.delete(profileId);
    }
  }
  function forget(profileId: string) {
    pending.current.delete(profileId);
    phase(profileId);
    setOrders(current => {
      if (!current || !(profileId in current)) return current;
      const next = { ...current }; delete next[profileId]; return next;
    });
  }
  return { orders, setOrders, phases, save, forget };
}
