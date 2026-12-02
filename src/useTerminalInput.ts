import { useState } from "react";

type Line = { text: string; history: string[]; cursor: number | null; original: string };
const empty: Line = { text: "", history: [], cursor: null, original: "" };

// Terminal input can contain sensitive text. Keep it in memory only, and
// never offer another project's command as a suggestion.
export function useTerminalInput(profileId: string) {
  const [lines, setLines] = useState(() => new Map<string, Line>());
  function update(change: (line: Line) => Line) {
    if (!profileId) return;
    setLines(current => {
      const line = current.get(profileId) ?? empty;
      const next = change(line);
      return next === line ? current : new Map(current).set(profileId, next);
    });
  }
  function navigate(step: -1 | 1) {
    update(line => {
      if (!line.history.length || (line.cursor === null && step > 0)) return line;
      const i = Math.max(0, (line.cursor ?? line.history.length) + step);
      if (i === line.history.length) return { ...line, cursor: null, text: line.original, original: "" };
      return { ...line, cursor: i, text: line.history[i], original: line.cursor === null ? line.text : line.original };
    });
  }
  function record(command: string, fromInput: boolean) {
    update(line => ({
      history: line.history.at(-1) === command ? line.history : [...line.history, command].slice(-100),
      cursor: null, original: "", text: fromInput ? "" : line.text
    }));
  }
  function forget(id: string) {
    setLines(current => {
      if (!current.has(id)) return current;
      const next = new Map(current); next.delete(id); return next;
    });
  }
  return { text: lines.get(profileId)?.text ?? "", edit: (text: string) => update(line => ({ ...line, text, cursor: null, original: "" })),
    navigate, record, forget };
}
