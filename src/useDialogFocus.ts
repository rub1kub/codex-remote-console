import { useLayoutEffect, type RefObject } from "react";

const dialogs: HTMLElement[] = [];
const focusable = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]';

export function useDialogFocus(ref: RefObject<HTMLElement>, open: boolean) {
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const previous = document.activeElement;
    dialogs.push(dialog);
    dialog.focus({ preventScroll: true });
    const cycle = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || dialogs.at(-1) !== dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(focusable)].filter(el => el.tabIndex >= 0 && el.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (!dialog.contains(document.activeElement) || !first || (event.shiftKey
        ? document.activeElement === first || document.activeElement === dialog
        : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last ?? dialog : first ?? dialog).focus();
      }
    };
    document.addEventListener("keydown", cycle);
    return () => {
      document.removeEventListener("keydown", cycle);
      dialogs.splice(dialogs.indexOf(dialog), 1);
      const restore = () => {
        if (previous instanceof HTMLElement && previous.isConnected &&
            (!dialogs.length || dialogs.at(-1)?.contains(previous))) previous.focus({ preventScroll: true });
      };
      restore();
      // React may restore selection to a still-mounted exit animation after
      // layout cleanup. Only repair that specific case, never steal focus
      // from another control or a newly opened dialog.
      queueMicrotask(() => {
        if (dialog.contains(document.activeElement) && !dialogs.includes(dialog)) restore();
      });
    };
  }, [open, ref]);
}
