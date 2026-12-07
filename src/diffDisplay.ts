const quotedPath = /"(?:\\.|[^"\\])*"/g;
const escapes = /(?:\\[23][0-7]{2})+|\\./g;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const unsafeDisplay = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}\ufeff]/u;

function displayQuotedPaths(line: string) {
  if (!line.includes("\\")) return line;
  // Match escapes as tokens so a quoted literal backslash is never confused
  // with the beginning of an octal byte. Decode only printable UTF-8 bytes.
  return line.replace(quotedPath, path => path.replace(escapes, token => {
    if (token.length < 4) return token;
    const bytes = Uint8Array.from(token.slice(1).split("\\"), value => Number.parseInt(value, 8));
    try {
      const text = decoder.decode(bytes);
      return unsafeDisplay.test(text) ? token : text;
    } catch {
      return token;
    }
  }));
}

export function formatDiffStatus(status: string) {
  return status.split("\n").map(line => /^[ MTADRCUX?!]{2} /.test(line) ? displayQuotedPaths(line) : line).join("\n");
}

const fileHeader = /^diff --(?:git|cc|combined) /;
const pathHeader = /^(?:--- |\+\+\+ |(?:rename|copy) (?:from|to) |Binary files )/;
type DiffDisplayClass = "file" | "diff-path" | "hunk" | "add" | "del" | "";

export function formatDiffLines(patch: string): Array<{ text: string; tone: DiffDisplayClass }> {
  let inHeader = false;
  return patch.split("\n").map(line => {
    if (fileHeader.test(line)) {
      inHeader = true;
      return { text: displayQuotedPaths(line), tone: "file" };
    }
    if (line.startsWith("@@")) {
      inHeader = false;
      return { text: line, tone: "hunk" };
    }
    if (line === "GIT binary patch") inHeader = false;
    if (inHeader && pathHeader.test(line)) return { text: displayQuotedPaths(line), tone: "diff-path" };
    // Inside a hunk, even a line spelled `--- "path"` is file content.
    return { text: line, tone: line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "" };
  });
}
