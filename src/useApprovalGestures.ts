import { useRef, type KeyboardEvent, type MouseEvent } from "react";

// Listen on the common React root of the dialog portal and the chat: a key
// repeat or the second click can land on entirely different DOM elements.
export function useApprovalGestures() {
  const heldKey = useRef("");
  const lastClick = useRef<{ time: number; x: number; y: number } | null>(null);
  return {
    onKeyDownCapture(event: KeyboardEvent) {
      if (event.key !== "Enter" && event.key !== " ") return;
      const inDialog = event.target instanceof Element && Boolean(event.target.closest(".approval-modal"));
      if (!event.repeat) heldKey.current = inDialog ? event.key : "";
      else if (inDialog || heldKey.current === event.key) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onKeyUpCapture(event: KeyboardEvent) {
      if (heldKey.current === event.key) heldKey.current = "";
    },
    onClickCapture(event: MouseEvent) {
      if (!event.detail) return; // Keyboard and assistive activation.
      const last = lastClick.current;
      if (last && Math.abs(event.clientX - last.x) <= 4 && Math.abs(event.clientY - last.y) <= 4 &&
          (event.detail > 1 || event.timeStamp - last.time < 500)) {
        // Replacing a button can reset the browser's native click count.
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      lastClick.current = event.target instanceof Element && event.target.closest(".approval-modal button")
        ? { time: event.timeStamp, x: event.clientX, y: event.clientY } : null;
    }
  };
}
