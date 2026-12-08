import { useRef, useState } from "react";
import type { ProjectFileContent } from "./types";

type CopyAction = {
  label: string; accessibleLabel?: string; retryLabel: string; retryText?: string; success?: string;
  copy: () => Promise<void>; disabled?: boolean; describedBy?: string;
};

export function ReportCopyButton({ copy, className }: { copy: () => Promise<void>; className?: string }) {
  return <FeedbackCopyButton copy={copy} className={className} label="Отчёт" accessibleLabel="Скопировать отчёт" retryLabel="Повторить копирование отчёта" />;
}

export function FeedbackCopyButton({ className, ...action }: CopyAction & { className?: string }) {
  return <CopyActions actions={[action]} className={className} />;
}

export function FileCopyActions({ file, binaryReasonId }: { file: ProjectFileContent; binaryReasonId?: string }) {
  return <CopyActions className="secondary-button" actions={[
    { label: "Путь", accessibleLabel: "Скопировать относительный путь", retryLabel: "Повторить копирование пути",
      retryText: "Повторить: путь", success: "Путь скопирован", copy: () => navigator.clipboard.writeText(file.path) },
    { label: file.truncated ? "Копировать начало" : "Текст",
      accessibleLabel: file.truncated ? "Скопировать только начало файла" : "Скопировать текст файла",
      retryLabel: file.truncated ? "Повторить копирование начала файла" : "Повторить копирование текста",
      retryText: file.truncated ? "Повторить: начало" : "Повторить: текст",
      success: file.truncated ? "Скопировано только начало файла" : "Текст скопирован",
      disabled: file.binary, describedBy: binaryReasonId, copy: () => navigator.clipboard.writeText(file.content) }
  ]} />;
}

function CopyActions({ actions, className }: { actions: CopyAction[]; className?: string }) {
  const [state, setState] = useState<{ phase: "pending" | "failed" | "copied"; label: string } | null>(null);
  const pending = useRef(false);
  async function perform(action: CopyAction) {
    if (action.disabled || pending.current) return;
    pending.current = true;
    setState({ phase: "pending", label: action.label });
    try { await action.copy(); setState({ phase: "copied", label: action.label }); }
    catch { setState({ phase: "failed", label: action.label }); }
    finally { pending.current = false; }
  }
  const last = actions.find(action => action.label === state?.label);
  return <div className="feedback-copy">
    <div className="feedback-copy-buttons">{actions.map(action => {
      const failed = last === action && state?.phase === "failed";
      return <button key={action.label} type="button" className={className} disabled={action.disabled}
        aria-disabled={action.disabled || state?.phase === "pending"}
        aria-label={failed ? action.retryLabel : action.accessibleLabel || action.label}
        aria-describedby={action.describedBy}
        onClick={() => void perform(action)}>{failed ? action.retryText || "Повторить" : action.label}</button>;
    })}</div>
    <small role="status">{state?.phase === "failed" ? "Буфер недоступен" : state?.phase === "copied" ? last?.success || "Скопировано" : state?.phase === "pending" ? "Копирую…" : ""}</small>
  </div>;
}
