import { useRef, useState } from "react";

export function ReportCopyButton({ copy, className }: { copy: () => Promise<void>; className?: string }) {
  const [state, setState] = useState<"idle" | "pending" | "failed" | "copied">("idle");
  const pending = useRef(false);
  async function handleClick() {
    if (pending.current) return;
    pending.current = true;
    setState("pending");
    try { await copy(); setState("copied"); }
    catch { setState("failed"); }
    finally { pending.current = false; }
  }
  return <div className="report-copy">
    <button type="button" className={className} aria-disabled={state === "pending"}
      aria-label={state === "failed" ? "Повторить копирование отчёта" : "Скопировать отчёт"}
      onClick={handleClick}>{state === "failed" ? "Повторить" : "Отчёт"}</button>
    <small role="status">{state === "failed" ? "Буфер недоступен" : state === "copied" ? "Скопировано" : state === "pending" ? "Копирую…" : ""}</small>
  </div>;
}
