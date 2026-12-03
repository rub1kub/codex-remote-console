export const MAX_QUICK_COMMANDS = 20;

export function uniqueQuickCommands(lines: readonly unknown[]): string[] {
  return [...new Set(lines.map(line => typeof line === "string" ? line.trim() : "").filter(Boolean))];
}
