import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testHistoryLimitRefresh(page, base) {
  page.setDefaultTimeout(4500);
  const profile = { id: "history-limit", name: "Лимит QA", mode: "local", projectPath: "/fixture/limit" };
  const history = Array.from({ length: 14 }, (_, i) => ({
    id: "chat-" + (i + 1), name: "Чат №" + (i + 1), cwd: profile.projectPath, source: "cli",
    updatedAt: 100 - i, createdAt: 1,
  }));
  let saved = { historyLimit: 80, autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false, animations: false };
  const pending = new EventEmitter(), lists = [], reads = [], sends = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => {
    if (r.request().method() === "GET") return r.fulfill({ json: { preferences: saved } });
    pending.emit("write", r);
  });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") {
      lists.push([q.searchTerm, saved.historyLimit]);
      const data = history.filter(t => t.name.includes(q.searchTerm ?? "")).slice(0, saved.historyLimit);
      emit({ type: "threads", viewId: q.viewId, result: { data } });
    }
    if (q.type === "readThread") {
      reads.push(q.threadId);
      emit({ type: "thread", viewId: q.viewId, result: { thread: { ...history.find(t => t.id === q.threadId),
        turns: [{ id: "old-turn", status: "completed", items: [{ id: "reply", type: "agentMessage", text: "Исходная переписка" }] }],
      } } });
    }
    if (q.type === "sendMessage") sends.push(q);
  }));
  const oldName = "Чат №14", rows = page.locator(".thread-list .thread-main");
  const oldRow = rows.getByText(oldName, { exact: true }), editor = page.locator(".composer textarea");
  const body = page.getByText("Исходная переписка", { exact: true });
  const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
  const limit = dialog.getByRole("spinbutton", { name: "Лимит истории", exact: true });
  const search = page.getByPlaceholder("Поиск чатов");
  const painted = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  async function openSettings() {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await dialog.getByRole("button", { name: "Поведение", exact: true }).click();
  }
  async function write(action) {
    const request = once(pending, "write", { signal: AbortSignal.timeout(4500) });
    await action();
    return (await request)[0];
  }
  async function accept(route) {
    saved = { ...saved, ...route.request().postDataJSON() };
    await route.fulfill({ json: { preferences: saved } });
  }
  await page.goto(base); await page.locator(".project-open").click();
  await oldRow.click(); await body.waitFor(); await editor.fill("Черновик старого чата");
  await openSettings();
  const rejected = await write(async () => { await limit.fill("10"); await limit.press("Enter"); });
  assert.deepEqual(lists, [["", 80]]);
  await rejected.fulfill({ status: 409, json: { error: "Тестовый отказ сохранения" } });
  await dialog.getByRole("alert").filter({ hasText: "Тестовый отказ сохранения" }).waitFor();
  assert.deepEqual(lists, [["", 80]]);
  await accept(await write(() => dialog.getByRole("button", { name: "Повторить", exact: true }).click()));
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  await painted();
  assert.equal(await rows.count(), 10, "saving the limit did not update the existing list");
  assert.deepEqual(lists, [["", 80], ["", 10]]);
  assert.equal(await oldRow.count(), 0);
  assert(await page.getByRole("heading", { name: oldName, exact: true }).isVisible());
  assert(await body.isVisible()); assert.equal(await editor.inputValue(), "Черновик старого чата");

  await search.fill(oldName); await oldRow.waitFor(); await openSettings();
  const first = await write(async () => { await limit.fill("11"); await limit.press("Enter"); });
  await limit.fill("12"); await limit.press("Enter");
  const second = await write(() => accept(first));
  assert.equal(lists.length, 3, "an intermediate save refreshed the list during a pending edit");
  await accept(second); await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  await oldRow.waitFor(); await painted();
  assert.deepEqual(lists, [["", 80], ["", 10], [oldName, 10], ["", 12], [oldName, 12]]);
  assert.equal(await search.inputValue(), oldName); assert.equal(await rows.count(), 1);
  assert.deepEqual(reads, ["chat-14"]); assert.deepEqual(sends, []);
  assert.equal(await editor.inputValue(), "Черновик старого чата");
}
