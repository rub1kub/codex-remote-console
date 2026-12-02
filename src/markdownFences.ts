type Section = { kind: "text"; text: string } | { kind: "code"; text: string; language: string };

// Slice from the source: display and clipboard share the same characters.
// Only the line breaks framing a closed fence belong to the Markdown syntax.
export function markdownSections(source: string): Section[] {
  const sections: Section[] = [];
  const fences = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)(?:\r\n|\n|\r|$)/gm;
  let start = 0;
  let open: { marker: string; language: string } | undefined;
  for (const match of source.matchAll(fences)) {
    const [, marker, info] = match;
    if (!open) {
      if (marker[0] === "`" && info.includes("`")) continue;
      if (start < match.index) sections.push({ kind: "text", text: source.slice(start, match.index) });
      open = { marker, language: info.trim().split(/\s+/, 1)[0].toLowerCase() };
    } else {
      if (marker[0] !== open.marker[0] || marker.length < open.marker.length || info.trim()) continue;
      const code = source.slice(start, match.index).replace(/(?:\r\n|\r|\n)$/, "");
      sections.push({ kind: "code", language: open.language, text: code });
      open = undefined;
    }
    start = match.index + match[0].length;
  }
  if (open) sections.push({ kind: "code", language: open.language, text: source.slice(start) });
  else if (start < source.length) sections.push({ kind: "text", text: source.slice(start) });
  return sections;
}
