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

function fileMentionRows(files: FileSearchResult[]) {
  const rows = files.map(file => {
    const slash = file.path.lastIndexOf("/");
    return { file, name: file.path.slice(slash + 1), directory: slash < 0 ? "" : file.path.slice(0, slash) };
  });
  return rows.map(row => {
    // Keep the shortest trailing directory that distinguishes this basename.
    for (let slash = row.directory.lastIndexOf("/"); slash > 0; slash = row.directory.lastIndexOf("/", slash - 1)) {
      const tail = row.directory.slice(slash + 1);
      if (!rows.some(other => other !== row && other.name === row.name &&
          (other.directory === tail || other.directory.endsWith(`/${tail}`)))) return { ...row, directory: `…/${tail}` };
    }
    return row;
  });
}

// The composer mounts a fresh picker for each project, chat and query. Its
// buttons can never be reused by the next draft, even before effect cleanup.
export function FileMentionPicker({ profileId, password, passwordEndpoint, query, onChoose }: Props) {
  const [rows, setRows] = useState<ReturnType<typeof fileMentionRows> | null>(null);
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
        if (!request.signal.aborted) setRows(fileMentionRows(data.files));
      } catch {
        if (!request.signal.aborted) setFailed(true);
      }
    }, 180);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [profileId, password, passwordEndpoint, query, attempt]);

  return <div className="composer-suggest mention-suggest file-mention-suggest" role="group" aria-label="Файлы для упоминания">
    {failed ? <>
      <span className="suggest-empty" role="status">Не удалось найти файлы.</span>
      <button type="button" onClick={() => { setRows(null); setFailed(false); setAttempt(n => n + 1); }}>Повторить поиск</button>
    </> : !rows ? (
      <span className="suggest-loading" role="status"><Loader2 size={14} className="spin" /> Ищу файлы</span>
    ) : !rows.length ? (
      <span className="suggest-empty" role="status">Файлы не найдены</span>
    ) : rows.map(({ file, name, directory }) => (
      <button key={file.path} type="button" aria-label={file.path} title={file.path} onClick={() => onChoose(file)}>
        <FileText size={14} aria-hidden="true" />
        <span className="file-mention-label" aria-hidden="true"><strong>{name}</strong><small>{directory || "Корень проекта"}</small></span>
      </button>
    ))}
  </div>;
}
