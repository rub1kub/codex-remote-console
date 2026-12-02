import { useEffect, useRef, useState } from "react";
import type { ProjectCommandResult } from "./types";

type CommandState = {
  command: string;
  running: boolean;
  lastCommand?: string;
  result?: ProjectCommandResult;
  error?: string;
};

// Keep only the last execution per project in this window. Hiding the panel
// does not cancel the HTTP request or release its in-flight guard.
export function useProjectCommands(key: string, defaultCommand: string) {
  const [byProject, setByProject] = useState<Record<string, CommandState>>({});
  const [openKey, setOpenKey] = useState("");
  const busy = useRef(new Set<string>());
  const initial: CommandState = { command: defaultCommand, running: false };
  const state = byProject[key] ?? initial;
  useEffect(() => { setOpenKey(current => current === key ? current : ""); }, [key]);

  function update(patch: Partial<CommandState>) {
    setByProject(current => ({ ...current, [key]: { ...(current[key] ?? initial), ...patch } }));
  }
  function open(preset = "") {
    if (!key) return;
    if (preset && !busy.current.has(key)) update({ command: preset });
    setOpenKey(key);
  }
  async function run(command: string, execute: (command: string) => Promise<ProjectCommandResult>) {
    const clean = command.trim();
    if (!key || !clean || busy.current.has(key)) return;
    busy.current.add(key);
    update({ command: clean, lastCommand: clean, running: true, result: undefined, error: undefined });
    try {
      update({ result: await execute(clean), running: false });
    } catch (failure) {
      update({ error: failure instanceof Error ? failure.message : "Команда не выполнилась.", running: false });
    } finally {
      busy.current.delete(key);
    }
  }
  return {
    ...state, visible: Boolean(key && openKey === key), open, close: () => setOpenKey(""),
    edit: (command: string) => { if (!busy.current.has(key)) update({ command }); }, run
  };
}
