import { useRef, type ReactNode } from "react";
import { useDialogFocus } from "./useDialogFocus";

// Keep shortcuts and focus in the foreground dialog, then return focus to
// the control that opened it. Escape never approves or confirms an action.
export function DialogBackdrop({ label, className = "modal-backdrop", dismiss, children }: {
  label: string; className?: string; dismiss?: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref, true);
  return <div ref={ref} tabIndex={-1} className={className} role="dialog" aria-modal="true" aria-label={label}
    onKeyDown={event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismiss?.();
      }
    }}>{children}</div>;
}
