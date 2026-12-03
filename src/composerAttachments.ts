import type { UserInput } from "./types";

// Only represent attachments that have a corresponding Codex input.
export type ComposerAttachment = { id: string; name: string } & (
  | { kind: "image"; url: string }
  | { kind: "file"; text: string }
  | { kind: "mention" | "skill"; path: string }
);

// Keep ordinary chips compact. For name collisions show just enough parent
// directories to distinguish the references; never rewrite the path sent to Codex.
export function attachmentLabel(item: ComposerAttachment, siblings: ComposerAttachment[]) {
  if (item.kind !== "mention") return item.name;
  const peers = siblings.filter(other => other !== item && other.name === item.name);
  if (!peers.length) return item.name;
  const parts = item.path.split(/[/\\]/);
  let length = 2;
  for (const peer of peers) {
    if (peer.kind !== "mention" || peer.path === item.path) continue;
    const other = peer.path.split(/[/\\]/);
    let shared = 0;
    while (shared < Math.min(parts.length, other.length) && parts.at(-shared - 1) === other.at(-shared - 1)) shared++;
    length = Math.max(length, shared + 1);
  }
  return length >= parts.length ? item.path : parts.slice(-length).join("/");
}

type ImportResult = { attachment: ComposerAttachment } | { reason: string };
const inlineByteLimit = 220_000;
const textExtension = /\.(?:txt|md|markdown|csv|tsv|log|jsonl?|ya?ml|xml|toml|ini|[cm]?[jt]sx?|css|html?|py|rs|sh)$/i;

export async function buildAttachmentFromFile(file: File, localProject: boolean): Promise<ImportResult> {
  const identity = { id: `att-${crypto.randomUUID()}`, name: file.name };
  if (file.type.startsWith("image/")) {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" && reader.result
        ? resolve(reader.result) : reject(new Error("Не удалось прочитать изображение."));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    return { attachment: { ...identity, kind: "image", url } };
  }
  const isText = file.type ? /^text\/|json|xml|yaml|javascript|typescript|markdown/i.test(file.type) : textExtension.test(file.name);
  if (isText && file.size <= inlineByteLimit) {
    // The empty string is valid file content, not a missing attachment.
    const text = await file.text();
    return { attachment: { ...identity, kind: "file", text } };
  }
  const path = (file as File & { path?: string }).path;
  if (localProject && path) return { attachment: { ...identity, kind: "mention", path } };
  return { reason: isText ? "размер превышает 220 000 байт" : "формат не поддерживается" };
}

function attachmentToInput(attachment: ComposerAttachment): UserInput {
  if (attachment.kind === "image") return { type: "image", url: attachment.url, detail: "auto" };
  if (attachment.kind === "file") return {
    type: "text", text: `<attachment name="${attachment.name}">\n${attachment.text}\n</attachment>`, text_elements: []
  };
  return { type: attachment.kind, name: attachment.name, path: attachment.path };
}

export function attachmentsToInput(text: string, attachments: ComposerAttachment[]): UserInput[] {
  const input = attachments.map(attachmentToInput);
  if (text.trim()) input.unshift({ type: "text", text: text.trim(), text_elements: [] });
  return input;
}
