import { FileText } from "lucide-react";
import { distinctFileLabel } from "./fileLabels";
import type { FileSummary } from "./types";

export function ChangedFileButton({ file, siblings, inspector, open }: {
  file: FileSummary; siblings: FileSummary[]; inspector?: boolean; open(file: FileSummary): void;
}) {
  const peers = siblings.filter(other => other.path !== file.path && other.label === file.label);
  const label = distinctFileLabel(file.label, file.path, peers.map(peer => peer.path));
  const operation = file.operation && <small>{file.operation}</small>;
  return (
    <button type="button" className={inspector ? "changed-file" : "changed-file file-summary-chip"}
      aria-label={`Открыть изменения: ${file.path}`} aria-description={file.operation} title={file.path} onClick={() => open(file)}>
      {inspector ? <FileText size={13} /> : operation}
      {label === file.path ? <span>{label}</span> : <>
        <span className="changed-file-label">{label}</span>
        <span className="changed-file-full-path" aria-hidden="true">{file.path}</span>
      </>}
      {inspector && operation}
    </button>
  );
}
