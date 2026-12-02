import { useRef, useState } from "react";
import type { SkillMetadata, SkillsListResult } from "./types";

type Catalog =
  | { phase: "idle" }
  | { phase: "loading"; profile: string; id: number }
  | { phase: "failed"; profile: string }
  | { phase: "ready"; profile: string; skills: SkillMetadata[] };

// The backend echoes viewId and drops old connection epochs. Keep the pending
// request scoped locally too: a dropped reply can never unblock a global flag.
export function useSkillCatalog() {
  const [state, setState] = useState<Catalog>({ phase: "idle" });
  const current = useRef(state), sequence = useRef(0);
  function publish(value: Catalog) { current.current = value; setState(value); }
  function reset() { if (current.current.phase !== "idle") publish({ phase: "idle" }); }
  function request(profile: string, send: (id: number) => void, retry = false) {
    const value = current.current;
    if (!profile || (value.phase !== "idle" && value.profile === profile && !(retry && value.phase === "failed"))) return;
    const id = ++sequence.current;
    publish({ phase: "loading", profile, id });
    send(id);
  }
  function receive(profile: string, id: number | undefined, result: SkillsListResult | null) {
    const value = current.current;
    if (value.phase !== "loading" || value.profile !== profile || value.id !== id) return false;
    publish(result ? { phase: "ready", profile, skills: result.data.flatMap(entry => entry.skills) } : { phase: "failed", profile });
    return true;
  }
  return { state, request, receive, reset };
}
