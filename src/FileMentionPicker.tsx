import { FileText, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { FileSearchResult } from "./types";

type Props = {
  profileId: string;
  password?: string;
  passwordEndpoint?: string;
  query: string;
  onChoose: (file: FileSearchResult) => void;
};

// The composer mounts a fresh picker for each project, chat and query. Its
// buttons can never be reused by the next draft, even before effect cleanup.
export function FileMentionPicker({ profileId, password, passwordEndpoint, query, onChoose }: Props) {
  const [files, setFiles] = useState<FileSearchResult[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/project/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profileId, password, passwordEndpoint, query }),
          signal: request.signal
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!Array.isArray(data.files)) throw new Error();
        if (!request.signal.aborted) setFiles(data.files);
      } catch {
        if (!request.signal.aborted) setFailed(true);
      }
    }, 180);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [profileId, password, passwordEndpoint, query, attempt]);

  return <div className="composer-suggest mention-suggest">
    {failed ? <>
      <span className="suggest-empty" role="status">Не удалось найти файлы.</span>
      <button type="button" onClick={() => { setFiles(null); setFailed(false); setAttempt(n => n + 1); }}>Повторить поиск</button>
    </> : !files ? (
      <span className="suggest-loading" role="status"><Loader2 size={14} className="spin" /> Ищу файлы</span>
    ) : !files.length ? (
      <span className="suggest-empty" role="status">Файлы не найдены</span>
    ) : files.map(file => (
      <button key={file.path} type="button" onClick={() => onChoose(file)}>
        <FileText size={14} /><span>{file.path}</span>
      </button>
    ))}
  </div>;
}
