import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

type Anchor = { x: number; y: number; opener: HTMLElement };

// Pointer menus anchor to the click; keyboard menus anchor to the focused row.
export function menuAnchor(event: MouseEvent | KeyboardEvent, opener: HTMLElement): Anchor | null {
  if ("key" in event && !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return null;
  event.preventDefault();
  event.stopPropagation();
  const box = opener.getBoundingClientRect();
  return "clientX" in event && (event.clientX || event.clientY)
    ? { x: event.clientX, y: event.clientY, opener }
    : { x: box.left, y: box.bottom, opener };
}

export function focusByArrow(root: HTMLElement, selector: string, key: string) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return false;
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>(selector)).filter(b => !b.disabled);
  if (!buttons.length) return false;
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next = key === "Home" ? 0 : key === "End" ? buttons.length - 1
    : key === "ArrowDown" ? (i + 1) % buttons.length : (i <= 0 ? buttons.length : i) - 1;
  buttons[next].focus();
  return true;
}

function revealFocusedItem(menu: HTMLDivElement) {
  const item = menu.ownerDocument.activeElement;
  if (!(item instanceof HTMLButtonElement) || item.parentElement !== menu) return;
  const padding = 4;
  const top = item.offsetTop - padding;
  const bottom = item.offsetTop + item.offsetHeight + padding;
  if (top < menu.scrollTop) menu.scrollTop = top;
  else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
}

export function ContextMenu({ anchor, label, dismiss, children }: {
  anchor: Anchor; label: string; dismiss: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const position = () => {
      menu.style.left = Math.max(8, Math.min(anchor.x, window.innerWidth - menu.offsetWidth - 8)) + "px";
      menu.style.top = Math.max(8, Math.min(anchor.y, window.innerHeight - menu.offsetHeight - 8)) + "px";
      revealFocusedItem(menu);
    };
    position();
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      if (menu.contains(document.activeElement) && anchor.opener.isConnected) anchor.opener.focus({ preventScroll: true });
    };
  }, [anchor]);
  return <div ref={ref} className="thread-context-menu" role="menu" aria-label={label}
    onClick={event => event.stopPropagation()}
    onKeyDown={event => {
      if (focusByArrow(event.currentTarget, "button", event.key)) {
        event.preventDefault();
        revealFocusedItem(event.currentTarget);
      }
      if (event.key === "Escape" || event.key === "Tab") {
        event.stopPropagation();
        if (event.key === "Escape") event.preventDefault();
        if (anchor.opener.isConnected) {
          anchor.opener.focus({ preventScroll: true });
          anchor.opener.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
        dismiss();
      }
    }}>{children}</div>;
}
