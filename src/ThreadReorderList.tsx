import { type DragEvent, type ReactNode, useRef } from "react";

type Side = "before" | "after";
type Move = (source: string, target: string, side: Side) => void;
const dragType = "application/x-codex-remote-thread";

export function ThreadReorderList({ enabled, children, move }: { enabled: boolean; children: ReactNode; move: Move }) {
  const source = useRef<HTMLElement | null>(null);
  const indicator = useRef<HTMLElement | null>(null);
  function clearLine() {
    if (indicator.current) delete indicator.current.dataset.dropSide;
    indicator.current = null;
  }
  function finish() {
    clearLine();
    if (source.current) delete source.current.dataset.dragging;
    source.current = null;
  }
  function row(e: DragEvent<HTMLDivElement>) {
    const found = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-thread-id]") : null;
    return found && e.currentTarget.contains(found) ? found : null;
  }
  function destination(e: DragEvent<HTMLDivElement>) {
    const from = source.current, to = row(e);
    if (!enabled || !from || !e.currentTarget.contains(from) || !to || from === to ||
        from.dataset.section !== to.dataset.section || !e.dataTransfer.types.includes(dragType)) return;
    const bounds = to.getBoundingClientRect();
    return { from, to, side: e.clientY < bounds.top + bounds.height / 2 ? "before" as const : "after" as const };
  }
  return <div className="thread-list"
    onDragStart={e => {
      const from = row(e);
      if (!enabled || !from || !(e.target instanceof Element) || !e.target.closest(".thread-main")) return;
      finish();
      source.current = from;
      from.dataset.dragging = "true";
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(dragType, "move");
    }}
    onDragOver={e => {
      const hit = destination(e);
      if (!hit) { clearLine(); return; }
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (indicator.current !== hit.to) clearLine();
      indicator.current = hit.to;
      if (hit.to.dataset.dropSide !== hit.side) hit.to.dataset.dropSide = hit.side;
    }}
    onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) clearLine(); }}
    onDrop={e => {
      const hit = destination(e);
      finish();
      if (!hit) return;
      e.preventDefault();
      move(hit.from.dataset.threadId!, hit.to.dataset.threadId!, hit.side);
    }}
    onDragEnd={finish}
  >{children}</div>;
}
