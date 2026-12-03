// Pair entire backtick runs, not individual ticks. Index the next run of
// each width so unmatched delimiters never rescan the rest of a long reply.
export function markdownCodeSpans(text: string) {
  const runs: { start: number; width: number; next?: number }[] = [];
  const last = new Map<number, number>();
  for (const match of text.matchAll(/`+/g)) {
    const width = match[0].length, previous = last.get(width);
    if (previous !== undefined) runs[previous].next = runs.length;
    last.set(width, runs.length);
    runs.push({ start: match.index, width });
  }
  const spans: { start: number; end: number; value: string }[] = [];
  for (let i = 0; i < runs.length; i++) {
    const { start, width, next } = runs[i];
    if (next === undefined) continue;
    const close = runs[next].start;
    let value = text.slice(start + width, close).replace(/\r\n?|\n/g, " ");
    if (value.startsWith(" ") && value.endsWith(" ") && /[^ ]/.test(value)) value = value.slice(1, -1);
    spans.push({ start, end: close + width, value });
    i = next;
  }
  return spans;
}
