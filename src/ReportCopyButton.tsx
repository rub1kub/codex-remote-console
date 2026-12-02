import { useRef, useState } from "react";

export function ReportCopyButton({ copy, className }: { copy: () => Promise<void>; className?: string }) {
  return <FeedbackCopyButton copy={copy} className={className} label="Отчёт" accessibleLabel="Скопировать отчёт" retryLabel="Повторить копирование отчёта" />;
}

export function FeedbackCopyButton({ copy, label, accessibleLabel = label, retryLabel, className, disabled }: {
  copy: () => Promise<void>; label: string; accessibleLabel?: string; retryLabel: string; className?: string; disabled?: boolean;
}) {
  const [state, setState] = useState<"idle" | "pending" | "failed" | "copied">("idle");
  const pending = useRef(false);
  async function handleClick() {
    if (disabled || pending.current) return;
    pending.current = true;
    setState("pending");
    try { await copy(); setState("copied"); }
    catch { setState("failed"); }
    finally { pending.current = false; }
  }
  return <div className="feedback-copy">
    <button type="button" className={className} disabled={disabled} aria-disabled={disabled || state === "pending"}
      aria-label={state === "failed" ? retryLabel : accessibleLabel}
      onClick={handleClick}>{state === "failed" ? "Повторить" : label}</button>
    <small role="status">{state === "failed" ? "Буфер недоступен" : state === "copied" ? "Скопировано" : state === "pending" ? "Копирую…" : ""}</small>
  </div>;
}
