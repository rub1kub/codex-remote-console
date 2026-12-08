import { useRef, useState } from "react";
import type { AppPreferences } from "./types";

type Patch = Partial<AppPreferences>;
type PreferenceView = { values: AppPreferences; enterToSendRecovery: "local" | "saving" | null };
const keys = (patch: Patch) => Object.keys(patch) as Array<keyof AppPreferences>;

async function requestPreferences(patch?: Patch) {
  const response = await fetch("/api/preferences", patch ? {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch)
  } : undefined);
  const data = await response.json() as { preferences?: Patch; error?: string };
  if (!response.ok || !data.preferences) throw new Error(data.error || `HTTP ${response.status}`);
  return data.preferences;
}

// Keep the confirmed server snapshot separate from the edits still on screen.
// Only one PATCH is in flight; keystrokes while it runs share the next write.
export function usePreferences(defaults: AppPreferences, onPersisted?: (before: AppPreferences, after: AppPreferences) => void) {
  const [view, setView] = useState<PreferenceView>({ values: defaults, enterToSendRecovery: null });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const current = useRef(defaults);
  const confirmed = useRef(defaults);
  const initialRead = useRef<Promise<void> | null>(null);
  const writes = useRef<Promise<void> | null>(null);
  const queued = useRef<Patch>({});
  const sending = useRef<Patch>({});
  const rejected = useRef<Patch>({});
  const failedRead = useRef(false);
  const enterOffInThisWindow = useRef(false);

  function publish() {
    const pending = { ...sending.current, ...queued.current };
    const values = { ...confirmed.current, ...pending };
    const localOff = enterOffInThisWindow.current;
    if (localOff) values.enterToSend = false;
    current.current = values;
    setView({ values, enterToSendRecovery: localOff ? (pending.enterToSend === false ? "saving" : "local") : null });
  }
  function confirm(data: Patch) {
    confirmed.current = { ...defaults, ...data };
    if (!confirmed.current.enterToSend) enterOffInThisWindow.current = false;
  }
  function load() {
    if (!initialRead.current) initialRead.current = requestPreferences().then(data => {
      confirm(data);
      failedRead.current = false;
      setLoaded(true);
      setError("");
      publish();
    }).catch((failure: Error) => {
      failedRead.current = true;
      setError(`Не удалось загрузить настройки. ${failure.message}`);
    });
    return initialRead.current;
  }
  async function drain() {
    await load();
    const before = confirmed.current;
    while (keys(queued.current).length) {
      const patch = sending.current = queued.current;
      queued.current = {};
      try {
        confirm(await requestPreferences(patch));
        failedRead.current = false;
        setLoaded(true);
        if (!keys(rejected.current).length) setError("");
      } catch (failure) {
        const retryable = { ...patch };
        for (const key of keys(queued.current)) delete retryable[key];
        if (keys(retryable).length) {
          // A failed attempt to turn off a send shortcut must not arm it again.
          if (retryable.enterToSend === false && confirmed.current.enterToSend) enterOffInThisWindow.current = true;
          Object.assign(rejected.current, retryable);
          setError(`Не удалось сохранить настройки. ${failure instanceof Error ? failure.message : "Нет ответа"}`);
        }
      }
      sending.current = {};
      publish();
    }
    writes.current = null;
    // Effects that read persisted preferences must follow the final confirmed
    // state, not the optimistic value or each intermediate write in the queue.
    if (confirmed.current !== before) onPersisted?.(before, confirmed.current);
  }
  function save(patch: Patch) {
    if (patch.enterToSend === true) enterOffInThisWindow.current = false;
    for (const key of keys(patch)) delete rejected.current[key];
    if (!failedRead.current && !keys(rejected.current).length) setError("");
    Object.assign(queued.current, patch);
    publish();
    return writes.current ??= drain();
  }
  function retry() {
    if (keys(rejected.current).length) return save({ ...rejected.current });
    if (failedRead.current) {
      initialRead.current = null;
      return load();
    }
  }
  function dismiss() {
    rejected.current = {};
    setError("");
  }
  return { ...view, current, loaded, error, load, save, retry, dismiss };
}
