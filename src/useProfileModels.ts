import { useMemo, useRef, useState } from "react";
import type { CodexProfile } from "./types";

type ByProfile = Record<string, string>;
function without(current: ByProfile, id: string) {
  if (current[id] === undefined) return current;
  const next = { ...current };
  delete next[id];
  return next;
}

export function useProfileModels() {
  const [saved, setProfiles] = useState<CodexProfile[]>([]);
  const [desired, setDesired] = useState<ByProfile>({});
  const [errors, setErrors] = useState<ByProfile>({});
  const writers = useRef(new Map<string, { next: string | null }>());
  const profiles = useMemo(() => !Object.keys(desired).length ? saved : saved.map(profile =>
    desired[profile.id] === undefined ? profile : { ...profile, model: desired[profile.id] || undefined }
  ), [saved, desired]);

  function dismiss(id: string) { setErrors(current => without(current, id)); }
  async function choose(id: string, model: string) {
    dismiss(id);
    setDesired(current => ({ ...current, [id]: model }));
    const active = writers.current.get(id);
    if (active) { active.next = model; return; }
    // At most one write per project. An empty string explicitly clears the model.
    const slot: { next: string | null } = { next: model };
    writers.current.set(id, slot);
    while (slot.next !== null) {
      const requested = slot.next;
      slot.next = null;
      try {
        const response = await fetch(`/api/profiles/${encodeURIComponent(id)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: requested })
        });
        const data = await response.json() as { profile?: CodexProfile; error?: string };
        const confirmed = data.profile;
        if (!response.ok || confirmed?.id !== id) throw new Error(data.error || "Не удалось переключить модель.");
        setProfiles(current => current.map(profile => profile.id === id ? { ...profile, model: confirmed.model } : profile));
      } catch (error) {
        if (slot.next === null) {
          const message = error instanceof Error ? error.message : "Не удалось переключить модель.";
          setErrors(current => ({ ...current, [id]: message }));
        }
      }
    }
    writers.current.delete(id);
    setDesired(current => without(current, id));
  }
  return { profiles, setProfiles, choose, errors, dismiss };
}
