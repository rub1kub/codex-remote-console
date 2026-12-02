import { useRef, useState } from "react";

type Notice = { kind: "status" | "alert"; text: string };
const reason = (error: unknown) => error instanceof Error ? error.message : "Нет ответа.";

export function useProfileTransfer(refresh: () => Promise<void>, log: (text: string) => void) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function run(action: "Импорт" | "Экспорт", work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice({ kind: "status", text: action === "Импорт" ? "Импортирую проекты…" : "Готовлю экспорт…" });
    try { await work(); }
    catch (error) { setNotice({ kind: "alert", text: `${action} не выполнен. ${reason(error)}` }); }
    finally { pending.current = false; setBusy(false); }
  }

  function importFile(file: File) {
    return run("Импорт", async () => {
      const text = await file.text();
      let bundle: unknown;
      try { bundle = JSON.parse(text); }
      catch { throw new Error("Некорректный JSON. Выберите JSON-файл экспорта проектов."); }
      const response = await fetch("/api/profiles/import", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundle })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.imported) || !Array.isArray(data.skipped)) {
        throw new Error(data?.error || (response.ok ? "Сервер не подтвердил результат." : `HTTP ${response.status}`));
      }
      const summary = `Импортировано проектов: ${data.imported.length}; пропущено: ${data.skipped.length}.`;
      log(summary);
      try { await refresh(); }
      catch (error) {
        setNotice({ kind: "alert", text: `${summary} Не удалось обновить список проектов. ${reason(error)}` });
        return;
      }
      setNotice({ kind: "status", text: summary });
    });
  }

  function exportFile() {
    return run("Экспорт", async () => {
      const response = await fetch("/api/profiles/export");
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.bundle) throw new Error(data?.error || "Не удалось получить файл проектов.");
      const blob = new Blob([`${JSON.stringify(data.bundle, null, 2)}\n`], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `codex-remote-projects-${new Date().toISOString().slice(0, 10)}.json`;
        link.click();
      } finally { URL.revokeObjectURL(url); }
      log("Проекты экспортированы без паролей");
      setNotice({ kind: "status", text: "Файл проектов подготовлен для скачивания." });
    });
  }
  return { busy, notice, importFile, exportFile };
}
