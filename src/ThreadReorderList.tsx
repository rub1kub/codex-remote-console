import { type ReactNode, useCallback, useEffect, useRef } from "react";

type Side = "before" | "after";
type Move = (source: string, target: string, side: Side) => void;
const dragType = "application/x-codex-remote-thread";

function row(list: HTMLElement, target: EventTarget | null) {
  const found = target instanceof Element ? target.closest<HTMLElement>("[data-thread-id]") : null;
  return found && list.contains(found) ? found : null;
}

export function ThreadReorderList({ enabled, children, move }: { enabled: boolean; children: ReactNode; move: Move }) {
  const source = useRef<HTMLElement | null>(null);
  const indicator = useRef<HTMLElement | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const stopWatchingScroll = useRef<(() => void) | null>(null);
  const clearLine = useCallback(() => {
    if (indicator.current) delete indicator.current.dataset.dropSide;
    indicator.current = null;
  }, []);
  const finish = useCallback(() => {
    clearLine();
    if (source.current) delete source.current.dataset.dragging;
    source.current = null;
    pointer.current = null;
    stopWatchingScroll.current?.();
    stopWatchingScroll.current = null;
  }, [clearLine]);
  useEffect(() => finish, [enabled, finish]);

  function destination(list: HTMLDivElement, target: EventTarget | null, y: number) {
    const from = source.current, to = row(list, target);
    if (!enabled || !from || !list.contains(from) || !to || from === to ||
        from.dataset.section !== to.dataset.section) return;
    const bounds = to.getBoundingClientRect();
    return { from, to, side: y < bounds.top + bounds.height / 2 ? "before" as const : "after" as const };
  }
  function showDestination(hit: ReturnType<typeof destination>) {
    if (!hit) { clearLine(); return; }
    if (indicator.current !== hit.to) clearLine();
    indicator.current = hit.to;
    if (hit.to.dataset.dropSide !== hit.side) hit.to.dataset.dropSide = hit.side;
  }
  function watchScroll(list: HTMLDivElement) {
    const doc = list.ownerDocument;
    const onScroll = (event: Event) => {
      const location = pointer.current;
      if (!location || !(event.target instanceof Node) || !event.target.contains(list)) return;
      // The list (or its sidebar on short windows) can move without dragover.
      showDestination(destination(list, doc.elementFromPoint(location.x, location.y), location.y));
    };
    doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
    stopWatchingScroll.current = () => doc.removeEventListener("scroll", onScroll, true);
  }
  return <div className="thread-list"
    onDragStart={e => {
      const from = row(e.currentTarget, e.target);
      if (!enabled || !from || !(e.target instanceof Element) || !e.target.closest(".thread-main")) return;
      finish();
      source.current = from;
      from.dataset.dragging = "true";
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(dragType, "move");
      watchScroll(e.currentTarget);
    }}
    onDragOver={e => {
      if (!source.current || !e.dataTransfer.types.includes(dragType)) { clearLine(); return; }
      pointer.current = { x: e.clientX, y: e.clientY };
      const hit = destination(e.currentTarget, e.target, e.clientY);
      showDestination(hit);
      if (!hit) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    }}
    onDragLeave={e => {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) {
        pointer.current = null;
        clearLine();
      }
    }}
    onDrop={e => {
      const list = e.currentTarget;
      const hit = e.dataTransfer.types.includes(dragType)
        ? destination(list, list.ownerDocument.elementFromPoint(e.clientX, e.clientY), e.clientY)
        : undefined;
      finish();
      if (!hit) return;
      e.preventDefault();
      move(hit.from.dataset.threadId!, hit.to.dataset.threadId!, hit.side);
    }}
    onDragEnd={finish}
  >{children}</div>;
}
