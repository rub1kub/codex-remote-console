type Mode = "text" | "escape" | "escape-intermediates" | "csi" | "osc" | "control-string";

const control = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;
const maxSgrParameters = 128;

// The renderer understands SGR, not general terminal commands. Keep only a
// bounded prefix for SGR; discard string controls as they arrive, even when
// their terminator and body span different messages.
export class TerminalOutputFilter {
  private mode: Mode = "text";
  private parameters: string | null = null;
  private stringEscape = false;

  private startCsi() {
    this.mode = "csi";
    this.parameters = "";
  }

  private startString(osc: boolean) {
    this.mode = osc ? "osc" : "control-string";
    this.stringEscape = false;
  }

  push(chunk: string) {
    const parts: string[] = [];
    let at = 0;
    while (at < chunk.length) {
      if (this.mode === "text") {
        control.lastIndex = at;
        const next = control.exec(chunk);
        if (!next) return parts.join("") + chunk.slice(at);
        if (next.index > at) parts.push(chunk.slice(at, next.index));
        at = next.index;
      }

      const code = chunk.charCodeAt(at);
      const char = chunk[at++];
      if (this.mode === "osc" || this.mode === "control-string") {
        if (code === 0x9c || (this.stringEscape && char === "\\") ||
            (this.mode === "osc" && code === 0x07) || code === 0x18 || code === 0x1a) {
          this.mode = "text";
        }
        this.stringEscape = code === 0x1b;
        continue;
      }

      if (code === 0x1b) { this.mode = "escape"; continue; }
      if (code === 0x9b) { this.startCsi(); continue; }
      if (code === 0x9d || code === 0x90 || code === 0x98 || code === 0x9e || code === 0x9f) {
        this.startString(code === 0x9d);
        continue;
      }
      if (code === 0x18 || code === 0x1a || code === 0x9c) { this.mode = "text"; continue; }
      if (code < 0x20) {
        if (char === "\r" || char === "\n" || char === "\t") parts.push(char);
        continue;
      }
      if (code >= 0x7f && code <= 0x9f) continue;

      if (this.mode === "escape") {
        if (char === "[") { this.startCsi(); continue; }
        if (char === "]" || "PX^_".includes(char)) { this.startString(char === "]"); continue; }
        if (code <= 0x2f) { this.mode = "escape-intermediates"; continue; }
        this.mode = "text";
        if (code > 0x7e) parts.push(char);
      } else if (this.mode === "escape-intermediates") {
        if (code <= 0x2f) continue;
        this.mode = "text";
        if (code > 0x7e) parts.push(char);
      } else if (this.mode === "csi") {
        if (code <= 0x3f) {
          this.parameters = code >= 0x30 && code <= 0x3b && this.parameters !== null &&
            this.parameters.length < maxSgrParameters ? this.parameters + char : null;
          continue;
        }
        if (char === "m" && this.parameters !== null) parts.push(`\x1b[${this.parameters}m`);
        else if (code > 0x7e) parts.push(char);
        this.mode = "text";
        this.parameters = null;
      }
    }
    return parts.join("");
  }
}
