import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { common, createLowlight } from "lowlight";
import type { ChatMessage } from "./types";
import { tableCells, tableHeader } from "./markdownTable";
import { markdownSections } from "./markdownFences";
import { markdownCodeSpans } from "./markdownCodeSpans";
import { SelectableReply } from "./SelectableReply";

const lowlight = createLowlight(common);

// hast -> React by hand: lowlight returns a tree, never an HTML string, so the
// no-dangerouslySetInnerHTML security boundary of this module holds (see below).
type HastNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
};

function hastToReact(node: HastNode, key: string): ReactNode {
  if (node.type === "text") return node.value ?? "";
  if (node.type === "element" || node.type === "root") {
    const children = (node.children ?? []).map((child, index) =>
      hastToReact(child, `${key}-${index}`)
    );
    if (node.type === "root") return children;
    const className = Array.isArray(node.properties?.className)
      ? node.properties.className.join(" ")
      : undefined;
    return (
      <span key={key} className={className}>
        {children}
      </span>
    );
  }
  return null;
}

function highlightedCode(code: string, language: string, keyPrefix: string): ReactNode {
  if (!language || !lowlight.registered(language)) return code;
  try {
    return hastToReact(lowlight.highlight(language, code) as HastNode, keyPrefix);
  } catch {
    return code;
  }
}

function CopyText({ text, label, compact = false }: { text: string; label: string; compact?: boolean }) {
  const [state, setState] = useState<"idle" | "pending" | "copied" | "failed">("idle");
  const pending = useRef<symbol | null>(null);
  const timer = useRef<number>();
  useEffect(() => () => {
    pending.current = null;
    window.clearTimeout(timer.current);
  }, []);

  async function copy() {
    if (pending.current) return;
    // Lock synchronously; another activation can arrive before React renders pending.
    const request = Symbol();
    pending.current = request;
    window.clearTimeout(timer.current);
    setState("pending");
    let result: "copied" | "failed";
    try { await navigator.clipboard.writeText(text); result = "copied"; }
    catch { result = "failed"; }
    if (pending.current !== request) return;
    pending.current = null;
    setState(result);
    timer.current = window.setTimeout(() => setState("idle"), 1800);
  }

  const title = state === "pending" ? "Копирую…" : state === "copied" ? "Скопировано" : state === "failed" ? "Не удалось скопировать" : label;
  return <button type="button" className={compact ? "reply-copy" : "code-block-copy"} title={title} aria-label={title}
    aria-disabled={state === "pending"} onClick={() => void copy()}>
    {compact && (state === "copied" ? <Check size={14} /> : <Copy size={14} />)}
    {(!compact || state !== "idle") && title}
  </button>;
}

const CodeBlock = memo(function CodeBlock({ code, language, muted, blockKey }: {
  code: string;
  language: string;
  muted: boolean;
  blockKey: string;
}) {
  const highlighted = useMemo(() => highlightedCode(code, language, blockKey), [code, language, blockKey]);
  return (
    <div className="code-block">
      <div className="code-block-bar">
        <span className="code-block-lang">{language || "код"}</span>
        <CopyText text={code} label="Копировать" />
      </div>
      <pre className={`message-code ${muted ? "muted" : ""}`}>
        {highlighted}
      </pre>
    </div>
  );
});

export const MessageContent = memo(function MessageContent({ message }: { message: ChatMessage }) {
  const blocks = renderTextBlocks(message);
  return <>
    {message.role === "assistant" ? <SelectableReply messageId={message.id}>{blocks}</SelectableReply> :
      <div className="message-content">{blocks}</div>}
    {message.role === "assistant" && message.text && <CopyText text={message.text} label="Скопировать ответ" compact />}
  </>;
});

// Index balanced destinations once, even for long replies with unfinished links.
function fileDestinationEnds(text: string) {
  const ends = new Map<number, number>(), opens: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") opens.length = 0;
    else if (ch === "\\" && ["(", ")", "\\"].includes(text[i + 1])) i++;
    else if (ch === "(") opens.push(i);
    else if (ch === ")") {
      const open = opens.pop();
      if (open !== undefined && text[open - 1] === "]") ends.set(open, i);
    }
  }
  return ends;
}

// Deliberately not HTML: every branch returns React elements so nothing from
// Codex's output can be interpreted as markup. Keep it that way — this is a
// security boundary, not just a formatting choice (see docs/project-knowledge-base.md §19).
export function renderInlineText(text: string, keyPrefix: string) {
  if (!/[`*_\[]/.test(text)) return [text];
  const spans = markdownCodeSpans(text);
  // Match emphasis and file references outside code; keep offsets into the
  // original text so a label can itself contain code. Never render the mask.
  let end = 0, masked = "";
  for (const span of spans) {
    masked += text.slice(end, span.start) + " ".repeat(span.end - span.start);
    end = span.end;
  }
  masked += text.slice(end);
  let index = 0;
  const content = (start: number, stop: number) => {
    const result: ReactNode[] = [];
    while (index < spans.length && spans[index].start < stop) {
      const span = spans[index++];
      if (span.end <= start) continue; // e.g. a previous file-reference destination
      if (span.start > start) result.push(text.slice(start, span.start));
      result.push(<code key={keyPrefix + "-c" + span.start} className="inline-code">{span.value}</code>);
      start = span.end;
    }
    if (start < stop) result.push(text.slice(start, stop));
    return result;
  };
  const nodes: ReactNode[] = [];
  const markup = /\[([^[\]\n]+)\]\(|\*\*[^*\n]+\*\*|\*[^*\n]+\*|(?<![a-zA-Zа-яА-Я0-9])_[^_\n]+_(?![a-zA-Zа-яА-Я0-9])/g;
  let destinations: Map<number, number> | undefined;
  let start = 0;
  for (let match; (match = markup.exec(masked)) !== null;) {
    const pos = match.index, key = keyPrefix + "-m" + pos;
    let stop = markup.lastIndex;
    if (match[1] !== undefined) {
      destinations ??= fileDestinationEnds(masked);
      const close = destinations.get(stop - 1);
      if (close === undefined || close === stop) {
        markup.lastIndex = pos + 1;
        continue;
      }
      const path = text.slice(stop, close).replace(/\\([()\\])/g, "$1");
      nodes.push(content(start, pos), <span key={key} className="file-reference" title={path}>{content(pos + 1, stop - 2)}</span>);
      stop = markup.lastIndex = close + 1;
    } else {
      nodes.push(content(start, pos), match[0].startsWith("**")
        ? <strong key={key}>{content(pos + 2, stop - 2)}</strong>
        : <em key={key}>{content(pos + 1, stop - 1)}</em>);
    }
    start = stop;
  }
  nodes.push(content(start, text.length));
  return nodes;
}

type MarkdownLineKind = "heading" | "list" | "quote" | "text" | "blank";
const listMarker = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]+)(?=\S)/;
const quoteMarker = /^([ \t]*)>[ \t]?/;
const maxListDepth = 8;

function indentColumn(spaces: string, column = 0) {
  for (const char of spaces) column += char === "\t" ? 4 - column % 4 : 1;
  return column;
}

function readListMarker(line: string) {
  const match = listMarker.exec(line);
  if (!match) return null;
  const [prefix, leading, marker, spacing] = match;
  const indent = indentColumn(leading);
  return {
    indent,
    textColumn: indentColumn(spacing, indent + marker.length),
    delimiter: marker.slice(-1),
    start: marker.length === 1 ? undefined : Number(marker.slice(0, -1)),
    textOffset: prefix.length
  };
}

function skipBlankLines(lines: string[], index: number) {
  while (index < lines.length && !lines[index].trim()) index += 1;
  return index;
}

function readQuoteLine(line: string) {
  const marker = quoteMarker.exec(line);
  return marker ? { indent: indentColumn(marker[1]), text: line.slice(marker[0].length) } : null;
}

type QuoteAt = (index: number) => ReturnType<typeof readQuoteLine>;

function renderMarkdownQuote(index: number, key: string, quoteAt: QuoteAt, minIndent = 0, maxIndent = Infinity) {
  const quoted: string[] = [];
  while (true) {
    const line = quoteAt(index);
    if (!line || line.indent < minIndent || line.indent >= maxIndent) break;
    quoted.push(line.text);
    index += 1;
  }
  if (!quoted.length) return null;
  return {
    node: <blockquote key={key} className="message-quote">{renderInlineText(quoted.join(" ").trim(), key)}</blockquote>,
    index,
  };
}

function renderMarkdownList(lines: string[], index: number, key: string, first: NonNullable<ReturnType<typeof readListMarker>>,
  markerAt: (index: number) => ReturnType<typeof readListMarker>, quoteAt: QuoteAt, baseIndent = 0, depth = 1): { node: ReactNode; index: number } {
  const ListTag = first.start === undefined ? "ul" : "ol";
  const maxSiblingIndent = Math.max(first.indent, baseIndent + 3);
  const items: ReactNode[] = [];
  let marker = first;

  while (true) {
    const itemKey = `${key}-${index}`;
    const text = lines[index].slice(marker.textOffset).trim();
    const children: ReactNode[] = [];
    index += 1;
    while (true) {
      const childIndex = skipBlankLines(lines, index);
      const child = markerAt(childIndex);
      const childKey = `${itemKey}-child-${childIndex}`;
      // The parent marker, including its number and following space, sets
      // the content column for a sublist or quote belonging to this item.
      if (!child) {
        const quote = renderMarkdownQuote(childIndex, childKey, quoteAt, marker.textColumn, marker.textColumn + 4);
        if (!quote) break;
        children.push(quote.node);
        index = quote.index;
        continue;
      }
      if (child.indent < marker.textColumn) break;
      const literalIndent = depth >= maxListDepth ? marker.textColumn : marker.textColumn + 4;
      if (child.indent >= literalIndent) {
        // Very deep lists and code-level indentation stay readable as source.
        // Do not turn unbounded indentation from a streamed reply into DOM depth.
        let end = childIndex + 1;
        while (true) {
          const next = skipBlankLines(lines, end);
          const nextMarker = markerAt(next);
          if (!nextMarker || nextMarker.indent < literalIndent) break;
          end = next + 1;
        }
        children.push(<pre key={childKey} className="message-code">{lines.slice(childIndex, end).join("\n")}</pre>);
        index = end;
      } else {
        const nested = renderMarkdownList(lines, childIndex, childKey, child, markerAt, quoteAt, marker.textColumn, depth + 1);
        children.push(nested.node);
        index = nested.index;
      }
    }
    items.push(<li key={itemKey}>{renderInlineText(text, itemKey)}{children}</li>);

    // Keep the existing break between top-level lists, but allow a blank
    // line between substeps without ending the parent item.
    const siblingIndex = depth > 1 ? skipBlankLines(lines, index) : index;
    const sibling = markerAt(siblingIndex);
    if (!sibling || sibling.delimiter !== first.delimiter || sibling.indent < baseIndent || sibling.indent > maxSiblingIndent) break;
    marker = sibling;
    index = siblingIndex;
  }

  return {
    node: <ListTag key={key} className="message-list" start={first.start === 1 ? undefined : first.start}>{items}</ListTag>,
    index
  };
}

function markdownLineKind(line: string): MarkdownLineKind {
  if (!line.trim()) return "blank";
  if (/^#{1,6}\s+\S/.test(line)) return "heading";
  if (listMarker.test(line)) return "list";
  if (quoteMarker.test(line)) return "quote";
  return "text";
}

export function renderMarkdownBlock(text: string, keyPrefix: string, muted: boolean, userInput = false) {
  const lines = text.split(/\r\n?|\n/);
  const blocks: ReactNode[] = [];
  const textClass = `message-text ${muted ? "muted" : ""}`;
  const isIndentedInput = (line: string) => userInput && /^(?: {4}| {0,3}\t)/.test(line);
  const markerAt = (at: number) => at < lines.length && !isIndentedInput(lines[at]) ? readListMarker(lines[at]) : null;
  const quoteAt: QuoteAt = at => at < lines.length && !isIndentedInput(lines[at]) ? readQuoteLine(lines[at]) : null;
  let index = 0;
  let blockIndex = 0;

  while (index < lines.length) {
    const kind = markdownLineKind(lines[index]);
    const key = `${keyPrefix}-block-${blockIndex++}`;

    if (kind !== "blank" && isIndentedInput(lines[index])) {
      // Pasted source is literal, including its initial indent. Re-parsing
      // its lines as prose, lists or emphasis can change what the code says.
      const start = index++;
      while (index < lines.length && (isIndentedInput(lines[index]) || !lines[index].trim())) index++;
      blocks.push(<pre key={key} className="message-code">{lines.slice(start, index).join("\n")}</pre>);
      continue;
    }

    if (kind === "blank") {
      index += 1;
      continue;
    }

    if (kind === "heading") {
      const match = lines[index].match(/^(#{1,6})\s+(.*)$/)!;
      const level = Math.min(match[1].length, 6);
      const HeadingTag = `h${Math.min(level + 3, 6)}` as "h4" | "h5" | "h6";
      blocks.push(
        <HeadingTag key={key} className="message-heading">
          {renderInlineText(match[2].trim(), key)}
        </HeadingTag>
      );
      index += 1;
      continue;
    }

    if (kind === "list") {
      const list = renderMarkdownList(lines, index, key, markerAt(index)!, markerAt, quoteAt);
      blocks.push(list.node);
      index = list.index;
      continue;
    }

    if (kind === "quote") {
      const quote = renderMarkdownQuote(index, key, quoteAt)!;
      blocks.push(quote.node);
      index = quote.index;
      continue;
    }

    const header = tableHeader(lines, index);
    if (header) {
      const start = index;
      index += 2;
      while (index < lines.length && markdownLineKind(lines[index]) === "text") index++;
      // Ragged input could otherwise expand a few KB into millions of empty cells.
      if (header.labels.length * (index - start - 1) > 8192) {
        blocks.push(<pre key={key} className="message-code">{lines.slice(start, index).join("\n")}</pre>);
        continue;
      }
      const rows = lines.slice(start + 2, index).map(tableCells);
      blocks.push(<div className="message-table-scroll" key={key} role="group" aria-label="Таблица сообщения" tabIndex={0}>
        <table><thead><tr>{header.labels.map((label, col) =>
          <th key={col} scope="col" style={{ textAlign: header.align[col] }}>{renderInlineText(label, key + "-h" + col)}</th>
        )}</tr></thead>
        {rows.length > 0 && <tbody>{rows.map((row, r) => <tr key={r}>{header.labels.map((_, col) =>
          <td key={col} style={{ textAlign: header.align[col] }}>{renderInlineText(row[col] ?? "", key + "-" + r + "-" + col)}</td>
        )}</tr>)}</tbody>}</table>
      </div>);
      continue;
    }

    const paragraph: string[] = [];
    do {
      paragraph.push(lines[index]);
      index += 1;
    } while (index < lines.length && !isIndentedInput(lines[index]) && markdownLineKind(lines[index]) === "text" && !tableHeader(lines, index));
    blocks.push(
      <p key={key} className={textClass}>
        {renderInlineText(userInput ? paragraph.join("\n") : paragraph.join(" ").trim(), key)}
      </p>
    );
  }

  return blocks;
}

export function renderTextBlocks(message: ChatMessage) {
  if (message.role === "tool") {
    return (
      <pre className={`message-code tool-output ${message.muted ? "muted" : ""}`}>
        {message.text}
      </pre>
    );
  }

  return markdownSections(message.text).map((part, index) => {
    const key = `${message.id}-${index}`;
    return part.kind === "code"
      ? <CodeBlock key={key} blockKey={key} code={part.text} language={part.language} muted={Boolean(message.muted)} />
      : renderMarkdownBlock(part.text, key, Boolean(message.muted), message.role === "user");
  });
}
