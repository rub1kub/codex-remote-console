import { FileText, Paperclip, Sparkles, X } from "lucide-react";
import type { ComposerAttachment } from "./composerAttachments";

export function ComposerAttachmentChip({ attachment, label, remove }: {
  attachment: ComposerAttachment;
  label: string;
  remove(id: string, button: HTMLButtonElement): void;
}) {
  const path = attachment.kind === "mention" ? attachment.path : "";
  const action = `Убрать вложение: ${path || attachment.name}`;
  return (
    <button type="button" className={`attachment-chip ${attachment.kind}`}
      aria-label={action} title={action} onClick={event => remove(attachment.id, event.currentTarget)}>
      {attachment.kind === "image" ? <img src={attachment.url} alt="" /> :
        attachment.kind === "mention" ? <FileText size={14} /> :
        attachment.kind === "skill" ? <Sparkles size={14} /> : <Paperclip size={14} />}
      <span className="attachment-short-label">{label}</span>
      {path && <span className="attachment-focus-path" aria-hidden="true">{path}</span>}
      <X size={12} />
    </button>
  );
}
