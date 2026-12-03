import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

type Mention = { owner: string; kind: "file" | "skill"; query: string; start: number; end: number };
const maxQuery = 80;

function atCaret(editor: HTMLTextAreaElement, owner: string): Mention | null {
  const { value, selectionStart: end, selectionEnd } = editor;
  if (end !== selectionEnd) return null;
  const offset = Math.max(0, end - "@skill:".length - maxQuery);
  const prefix = value.slice(offset, end), marker = prefix.lastIndexOf("@");
  if (marker < 0) return null;
  const start = offset + marker;
  if (start && !/\s/.test(value[start - 1])) return null;
  const token = prefix.slice(marker + 1), skill = /^skill:/i.test(token);
  const query = skill ? token.slice(6) : token;
  if ((!skill && !query) || query.length > maxQuery || /\s/.test(query)) return null;
  return { owner, kind: skill ? "skill" : "file", query, start, end };
}

function same(a: Mention | null, b: Mention | null) {
  return a === b || Boolean(a && b && a.owner === b.owner && a.start === b.start &&
    a.end === b.end && a.kind === b.kind && a.query === b.query);
}

export function useComposerMention(ref: RefObject<HTMLTextAreaElement>, owner: string, value: string, setValue: (text: string) => void) {
  const [tracked, setTracked] = useState<Mention | null>(null);
  const mention = tracked?.owner === owner ? tracked : null;
  const restore = useRef<{ owner: string; value: string; caret: number } | null>(null);
  const refresh = useCallback(() => {
    const next = ref.current ? atCaret(ref.current, owner) : null;
    setTracked(previous => same(previous, next) ? previous : next);
  }, [ref, owner]);

  useLayoutEffect(() => {
    const editor = ref.current, pending = restore.current;
    restore.current = null;
    if (editor && pending?.owner === owner && pending.value === value) {
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(pending.caret, pending.caret);
    }
    // Controlled changes (e.g. /skills, or restoring another draft) need not
    // dispatch an input or select event.
    refresh();
  }, [owner, value, ref, refresh]);

  function choose(kind: Mention["kind"], attach: () => boolean) {
    const editor = ref.current;
    if (!editor || editor.value !== value || !mention || mention.kind !== kind ||
        !same(mention, atCaret(editor, owner)) || !attach()) return;
    const next = value.slice(0, mention.start) + value.slice(mention.end);
    restore.current = { owner, value: next, caret: mention.start };
    setValue(next);
  }
  return { mention, choose, refresh };
}
