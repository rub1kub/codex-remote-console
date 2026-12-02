type Alignment = "left" | "center" | "right";

// Keep escaped pipes inside their cell (also inside inline code).
export function tableCells(line: string): string[] {
  const row = line.trim();
  const cells: string[] = [];
  let cell = "", lastPipe = -1;
  for (let i = 0; i < row.length; i++) {
    if (row[i] === "\\" && row[i + 1] === "|") { cell += "|"; i++; }
    else if (row[i] === "\\" && row[i + 1] === "\\") { cell += "\\\\"; i++; }
    else if (row[i] === "|") {
      if (i !== 0) cells.push(cell.trim());
      cell = ""; lastPipe = i;
    } else cell += row[i];
  }
  if (lastPipe !== row.length - 1) cells.push(cell.trim());
  return cells;
}

export function tableHeader(lines: string[], at: number) {
  const divider = lines[at + 1];
  if (!divider || !lines[at].includes("|") || !/^\s*[:|-][\s:|-]*$/.test(divider)) return null;
  const labels = tableCells(lines[at]), markers = tableCells(divider);
  if (!labels.length || markers.length !== labels.length || markers.some(value => !/^:?-+:?$/.test(value))) return null;
  const align: Alignment[] = markers.map(value => value.endsWith(":") ? value.startsWith(":") ? "center" : "right" : "left");
  return { labels, align };
}
