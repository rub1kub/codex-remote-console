import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { common, createLowlight } from "lowlight";
import type { ChatMessage } from "./types";
import { tableCells, tableHeader } from "./markdownTable";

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
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const title = state === "copied" ? "Скопировано" : state === "failed" ? "Не удалось скопировать" : label;
  return <button type="button" className={compact ? "reply-copy" : "code-block-copy"} title={title} aria-label={title}
    onClick={async () => {
      try { await navigator.clipboard.writeText(text); setState("copied"); }
      catch { setState("failed"); }
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setState("idle"), 1800);
    }}>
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
  return <>
    <div className="message-content">{renderTextBlocks(message)}</div>
    {message.role === "assistant" && message.text && <CopyText text={message.text} label="Скопировать ответ" compact />}
  </>;
});

// Deliberately not HTML: every branch returns React elements so nothing from
// Codex's output can be interpreted as markup. Keep it that way — this is a
// security boundary, not just a formatting choice (see docs/project-knowledge-base.md §19).
export function renderInlineText(text: string, keyPrefix: string) {
  return text
    .split(/(`[^`\n]+`|\[[^\]\n]+\]\([^)]+\)|\*\*[^*\n]+\*\*|\*[^*\n]+\*|(?<![a-zA-Zа-яА-Я0-9])_[^_\n]+_(?![a-zA-Zа-яА-Я0-9]))/g)
    .map((part, index) => {
      const key = `${keyPrefix}-inline-${index}`;
      const codeMatch = part.match(/^`([^`]+)`$/);
      if (codeMatch) {
        return (
          <code key={key} className="inline-code">
            {codeMatch[1]}
          </code>
        );
      }

      const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        return (
          <span key={key} className="file-reference" title={linkMatch[2]}>
            {linkMatch[1]}
          </span>
        );
      }

      const boldMatch = part.match(/^\*\*([^*]+)\*\*$/);
      if (boldMatch) {
        return <strong key={key}>{boldMatch[1]}</strong>;
      }

      const italicMatch = part.match(/^\*([^*]+)\*$/) || part.match(/^_([^_]+)_$/);
      if (italicMatch) {
        return <em key={key}>{italicMatch[1]}</em>;
      }

      return part;
    });
}

type MarkdownLineKind = "heading" | "unordered" | "ordered" | "quote" | "text" | "blank";

function markdownLineKind(line: string): MarkdownLineKind {
  if (!line.trim()) return "blank";
  if (/^#{1,6}\s+\S/.test(line)) return "heading";
  if (/^\s*[-*]\s+\S/.test(line)) return "unordered";
  if (/^\s*\d+[.)]\s+\S/.test(line)) return "ordered";
  if (/^\s*>\s?/.test(line)) return "quote";
  return "text";
}

export function renderMarkdownBlock(text: string, keyPrefix: string, muted: boolean) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  const textClass = `message-text ${muted ? "muted" : ""}`;
  let index = 0;
  let blockIndex = 0;

  while (index < lines.length) {
    const kind = markdownLineKind(lines[index]);
    const key = `${keyPrefix}-block-${blockIndex++}`;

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

    if (kind === "unordered" || kind === "ordered") {
      const itemPattern = kind === "unordered" ? /^\s*[-*]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/;
      const items: string[] = [];
      while (index < lines.length && markdownLineKind(lines[index]) === kind) {
        const itemMatch = lines[index].match(itemPattern);
        items.push(itemMatch ? itemMatch[1] : lines[index]);
        index += 1;
      }
      const ListTag = kind === "unordered" ? "ul" : "ol";
      blocks.push(
        <ListTag key={key} className="message-list">
          {items.map((item, itemIndex) => (
            <li key={`${key}-item-${itemIndex}`}>{renderInlineText(item.trim(), `${key}-${itemIndex}`)}</li>
          ))}
        </ListTag>
      );
      continue;
    }

    if (kind === "quote") {
      const quoted: string[] = [];
      while (index < lines.length && markdownLineKind(lines[index]) === "quote") {
        quoted.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push(
        <blockquote key={key} className="message-quote">
          {renderInlineText(quoted.join(" ").trim(), key)}
        </blockquote>
      );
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
    } while (index < lines.length && markdownLineKind(lines[index]) === "text" && !tableHeader(lines, index));
    blocks.push(
      <p key={key} className={textClass}>
        {renderInlineText(paragraph.join(" ").trim(), key)}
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

  return message.text
    .split("```")
    .map((part, index) => {
      const key = `${message.id}-${index}`;
      if (!part.trim()) return null;

      if (index % 2 === 1) {
        const hintMatch = part.match(/^([a-zA-Z0-9_+-]*)\n/);
        const language = (hintMatch?.[1] ?? "").toLowerCase();
        const code = (hintMatch ? part.slice(hintMatch[0].length) : part).trim();
        return (
          <CodeBlock
            key={key}
            blockKey={key}
            code={code}
            language={language}
            muted={Boolean(message.muted)}
          />
        );
      }

      return renderMarkdownBlock(part, key, Boolean(message.muted));
    })
    .flat();
}
