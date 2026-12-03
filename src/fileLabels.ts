// Only the label is shortened. The original path is always used for actions.
export function distinctFileLabel(name: string, path: string, sameNamePaths: readonly (string | undefined)[]) {
  if (!sameNamePaths.length) return name;
  const parts = path.split(/[/\\]/);
  let length = 2;
  for (const peer of sameNamePaths) {
    if (!peer || peer === path) continue;
    const other = peer.split(/[/\\]/);
    let shared = 0;
    while (shared < Math.min(parts.length, other.length) && parts.at(-shared - 1) === other.at(-shared - 1)) shared++;
    length = Math.max(length, shared + 1);
  }
  return length >= parts.length ? path : parts.slice(-length).join("/");
}
