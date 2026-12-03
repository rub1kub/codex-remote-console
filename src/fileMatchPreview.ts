import type { ContentSearchMatch, ProjectFileContent } from "./types";

export function fileMatchPreview(file?: ProjectFileContent, match?: ContentSearchMatch) {
  if (!file || file.binary || !match || file.path !== match.path) return null;
  const lines = file.content.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop(); // A trailing newline does not start a search hit.
  const row = match.line, live = lines[row - 1];
  let notice = "";
  if (live === undefined) {
    notice = file.truncated ? `Строка ${row} за пределами предпросмотра.` : `Строки ${row} больше нет в файле.`;
  } else if (file.truncated && row === lines.length && !file.content.endsWith("\n")) {
    notice = `Строка ${row} показана в предпросмотре не полностью.`;
  } else if (match.excerpt ? !live.includes(match.text) : live !== match.text) {
    notice = `Строка ${row} изменилась после поиска.`;
  }
  return { match, lines, notice, activeLine: notice ? undefined : row };
}
