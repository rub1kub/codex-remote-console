import { useLayoutEffect, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { DialogBackdrop } from "./DialogBackdrop";

export function DeleteProfileDialog({ id, title, dismiss, removed }: {
  id: string; title: string; dismiss: () => void; removed: () => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirmButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (error) confirmButton.current?.focus(); }, [error]);
  function cancel() {
    if (!pending.current) dismiss();
  }
  async function confirm() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: "DELETE", signal: AbortSignal.timeout(15000) });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.deleted !== "boolean") {
        throw new Error(typeof result?.error === "string" ? result.error :
          response.ok ? "Сервер не подтвердил удаление." : `HTTP ${response.status}`);
      }
      // The endpoint returns false when another window has already removed this ID.
    } catch (cause) {
      const reason = cause instanceof Error && cause.name === "TimeoutError" ? "Сервер не ответил вовремя." :
        cause instanceof Error ? cause.message : "Нет ответа от сервера.";
      setError(`Не удалось подтвердить удаление проекта. ${reason}`);
      return;
    } finally {
      pending.current = false;
      setBusy(false);
    }
    removed();
  }
  return <DialogBackdrop label="Удалить проект" dismiss={cancel}>
    <div className="profile-modal chat-modal confirm-modal">
      <div className="modal-head">
        <div><h2>Удалить проект?</h2><p>{title}</p></div>
        <button type="button" className="icon-button" aria-label="Отменить удаление проекта" disabled={busy} onClick={cancel}><X size={16} /></button>
      </div>
      <p className="confirm-copy">Проект будет удален из списка вместе с сохраненным подключением.
        Файлы на диске не изменятся. Действие нельзя отменить.</p>
      {error && <p className="profile-save-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={cancel}>Отмена</button>
        <button ref={confirmButton} type="button" className="danger-button strong" disabled={busy} onClick={() => void confirm()}>
          <Trash2 size={15} />{busy ? "Удаляю…" : error ? "Повторить удаление" : "Удалить"}
        </button>
      </div>
    </div>
  </DialogBackdrop>;
}
