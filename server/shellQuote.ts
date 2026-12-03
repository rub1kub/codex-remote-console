// Shared by the Bash command runner, SSH startup and the renderer's command previews.
export function shellQuote(value: string) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function shellQuotePath(value: string) {
  if (value === "~") return "~";
  if (value.startsWith("~/")) {
    const rest = value
      .slice(2)
      .split("/")
      .filter(Boolean)
      .map(shellQuote)
      .join("/");
    return rest ? `~/${rest}` : "~";
  }
  return shellQuote(value);
}
