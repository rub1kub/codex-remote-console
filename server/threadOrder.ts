export type OrderSection = "recent" | "pinned";
export type ThreadOrder = Partial<Record<OrderSection, string[]>>;
export type OrderChange = { section: OrderSection } & (
  { reset: true } | { visibleIds: string[]; sourceId: string; targetId: string; side: "before" | "after" }
);

// Unranked (new) chats keep their incoming date order. Retain ranked IDs
// outside the current history page when writing a move.
export function orderWithNewFirst(visible: string[], saved: string[]) {
  const ranked = new Set(saved);
  return [...visible.filter(id => !ranked.has(id)), ...saved];
}

export function changeThreadOrder(current: ThreadOrder, change: OrderChange): ThreadOrder {
  if (!change || !["pinned", "recent"].includes(change.section)) throw new Error("Неизвестная группа чатов.");
  const next = { ...current };
  if ("reset" in change && change.reset === true) {
    delete next[change.section];
    return next;
  }
  if (!("visibleIds" in change)) throw new Error("Не указан список чатов.");
  const { visibleIds, sourceId, targetId, side } = change;
  if (!Array.isArray(visibleIds) || visibleIds.length > 10000 ||
      !visibleIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 256) ||
      new Set(visibleIds).size !== visibleIds.length || sourceId === targetId ||
      !visibleIds.includes(sourceId) || !visibleIds.includes(targetId) || !["before", "after"].includes(side)) {
    throw new Error("Некорректное перемещение чата.");
  }
  const ids = orderWithNewFirst(visibleIds, current[change.section] ?? []).filter(id => id !== sourceId);
  ids.splice(ids.indexOf(targetId) + Number(side === "after"), 0, sourceId);
  next[change.section] = ids.slice(0, 10000);
  return next;
}
