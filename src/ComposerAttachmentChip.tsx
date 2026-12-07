import { FileText, Sparkles, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { ComposerAttachment } from "./composerAttachments";
import { DialogBackdrop } from "./DialogBackdrop";

const byteCount = new Intl.NumberFormat("ru-RU");

export function ComposerAttachmentChip({ attachment, label, siblings, remove, renderLayer }: {
  attachment: ComposerAttachment;
  label: string;
  siblings: ComposerAttachment[];
  remove(id: string, button: HTMLButtonElement): void;
  renderLayer(content: ReactNode): ReactNode;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  if (attachment.kind === "file" || attachment.kind === "image") {
    const peers = siblings.filter(item => item.kind === attachment.kind && item.name === attachment.name);
    const size = byteCount.format(attachment.size) + " Б";
    const badge = peers.length > 1 ? `№${peers.findIndex(item => item.id === attachment.id) + 1} · ${size}` : "";
    const description = badge ? label + " · " + badge : label;
    const view = "Просмотреть вложение: " + description;
    const drop = "Убрать вложение: " + description;
    return <>
      <div className={`attachment-chip ${attachment.kind} previewable-attachment-chip`} role="group" aria-label={description}>
        <button type="button" className="attachment-open" aria-label={view} title={view} aria-haspopup="dialog"
          onClick={() => setPreviewOpen(true)}>
          {attachment.kind === "image" ? <img src={attachment.url} alt="" /> : <FileText size={14} />}
          <span>{label}</span>{badge && <small>{badge}</small>}
        </button>
        <button type="button" className="attachment-remove" aria-label={drop} title={drop}
          onClick={event => remove(attachment.id, event.currentTarget)}><X size={12} /></button>
      </div>
      {previewOpen && renderLayer(<DialogBackdrop label="Предпросмотр вложения" dismiss={() => setPreviewOpen(false)}>
        <section className="profile-modal attachment-preview">
          <div className="modal-head">
            <div><h2>{label}</h2><p>{badge || size}</p></div>
            <button type="button" className="icon-button" aria-label="Закрыть" onClick={() => setPreviewOpen(false)}><X size={16} /></button>
          </div>
          {attachment.kind === "image"
            ? <img className="attachment-preview-image" src={attachment.url} alt={description} />
            : attachment.text ? <pre tabIndex={0} aria-label="Содержимое файла">{attachment.text}</pre> : <p>Файл пустой.</p>}
        </section>
      </DialogBackdrop>)}
    </>;
  }
  const path = attachment.kind === "mention" ? attachment.path : "";
  const action = `Убрать вложение: ${path || attachment.name}`;
  return (
    <button type="button" className={`attachment-chip ${attachment.kind}`}
      aria-label={action} title={action} onClick={event => remove(attachment.id, event.currentTarget)}>
      {attachment.kind === "mention" ? <FileText size={14} /> : <Sparkles size={14} />}
      <span className="attachment-short-label">{label}</span>
      {path && <span className="attachment-focus-path" aria-hidden="true">{path}</span>}
      <X size={12} />
    </button>
  );
}
