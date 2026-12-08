import { useLayoutEffect, useRef, type RefObject } from "react";

type Selection = Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd" | "selectionDirection">;
const maxSelections = 250;

function restore(editor: HTMLTextAreaElement, saved?: Selection) {
  if (!saved || saved.value !== editor.value) return false;
  if (editor.selectionStart !== saved.selectionStart || editor.selectionEnd !== saved.selectionEnd ||
      editor.selectionDirection !== saved.selectionDirection) {
    editor.setSelectionRange(saved.selectionStart, saved.selectionEnd, saved.selectionDirection);
  }
  return true;
}

export function useDraftSelection(ref: RefObject<HTMLTextAreaElement>, owner: string) {
  // Keep selection local to the window. An index from different text may
  // point at an unrelated edit, even when both drafts have the same length.
  const selections = useRef(new Map<string, Selection>());
  const previousOwner = useRef(owner);
  const pendingFocus = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (previousOwner.current === owner) return;
    previousOwner.current = owner;
    pendingFocus.current = null;
    const editor = ref.current;
    if (!editor) return;
    if (restore(editor, selections.current.get(owner))) {
      // Sequential focus can reset the selection of an unfocused textarea.
      if (editor !== editor.ownerDocument.activeElement) pendingFocus.current = owner;
    } else {
      editor.setSelectionRange(editor.value.length, editor.value.length);
    }
  }, [owner, ref]);

  function remember(editor: HTMLTextAreaElement, value = editor.value) {
    if (pendingFocus.current === owner) return;
    const cache = selections.current;
    if (!value) { cache.delete(owner); return; }
    const { selectionStart, selectionEnd, selectionDirection } = editor;
    const previous = cache.get(owner);
    if (previous?.value === value && previous.selectionStart === selectionStart &&
        previous.selectionEnd === selectionEnd && previous.selectionDirection === selectionDirection) return;
    cache.delete(owner);
    cache.set(owner, { value: previous?.value === value ? previous.value : value, selectionStart, selectionEnd, selectionDirection });
    const oldest = cache.keys().next().value;
    if (cache.size > maxSelections && oldest !== undefined) cache.delete(oldest);
  }

  function restoreOnFocus(editor: HTMLTextAreaElement) {
    if (pendingFocus.current !== owner) return;
    pendingFocus.current = null;
    // An explicit selection may precede focus, e.g. select-all then replace.
    // Only recover from the caret collapse caused by entering the field.
    if (editor.selectionStart !== editor.selectionEnd) return;
    restore(editor, selections.current.get(owner));
  }

  return { remember, restoreOnFocus, followPointer: () => { pendingFocus.current = null; } };
}
