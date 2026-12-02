import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { EventEmitter, once } from "node:events";

const { CodexBridge } = createRequire(import.meta.url)("../build/server/codexBridge.js");

export async function testChatCompaction(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "compact", name: "Сжатие QA", mode: "local", projectPath: "/fixture/compact" };
  const thread = id => ({ id, name: id, preview: id, updatedAt: 10, createdAt: 10, source: "cli", cwd: profile.projectPath, turns: [] });
  const bridge = new CodexBridge(profile), events = new EventEmitter(), rpc = [], compact = [], sends = [];
  // Use the real bridge's JSONL request/notification handling without
  // spawning Codex or compressing any history. Delay the wire answers.
  bridge.rpcStream = { writable: true, destroyed: false, write(line) {
    rpc.push(JSON.parse(line)); events.emit("rpc"); return true;
  }, end() {} };
  const receive = value => bridge.handleLine(JSON.stringify(value));
  let emit;
  bridge.on("notification", message => emit({ type: "notification", message }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(async raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: ["Первый", "Второй"].map(thread) } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      if (q.type === "sendMessage") sends.push(q);
      if (q.type === "compactThread") {
        compact.push(q);
        try { const result = await bridge.compactThread(q.threadId); emit({ type: "turn", viewId: q.viewId, result }); }
        catch (e) { emit({ type: "error", operation: q.type, viewId: q.viewId, message: e.message }); }
      }
    });
  });
  const a = "Первый", b = "Второй", row = id => page.locator(`.thread-row[data-thread-id="${id}"]`);
  const menu = page.getByRole("menuitem", { name: "Сжать", exact: true });
  const openMenu = () => row(a).locator(".thread-main").press("Shift+F10");
  const select = async id => { await row(id).locator(".thread-main").click();
    await page.locator(".chat-title h1", { hasText: id }).waitFor();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor(); };
  const start = () => receive({ method: "turn/started", params: { threadId: a, turn: { id: "compact-turn" } } });
  const end = (id, turnId) => receive({ method: "turn/completed", params: { threadId: id, turn: { id: turnId, status: "completed" } } });
  async function next(index) {
    while (!rpc[index]) await once(events, "rpc", { signal: AbortSignal.timeout(5000) });
    assert.equal(rpc[index].method, "thread/compact/start"); assert.equal(rpc[index].params.threadId, a);
    return rpc[index].id;
  }
  try {
    await page.goto(base); await page.locator(".project-open").click(); await select(b);
    const editor = page.locator(".composer textarea"); await editor.fill("Оставить во втором");
    await openMenu(); await menu.click(); const first = await next(0);
    await row(a).getByRole("status").filter({ hasText: "Сжимаю" }).waitFor();
    await openMenu(); assert(await menu.isDisabled()); await page.keyboard.press("Escape");
    assert.equal(rpc.length, 1); assert.equal(await page.locator(".send-button.queue").count(), 0);
    await select(a); await page.locator(".task-status-main").filter({ hasText: "Сжимаю контекст" }).waitFor(); await select(b);
    receive({ id: first, error: { code: -32000, message: "Тестовый отказ сжатия" } });
    await row(a).getByRole("status").filter({ hasText: "Тестовый отказ" }).waitFor();
    assert.equal(await page.locator(".error-banner").filter({ hasText: "Тестовый отказ" }).count(), 0);
    assert.equal(await editor.inputValue(), "Оставить во втором");
    await openMenu(); await menu.click(); const second = await next(1);
    assert.notEqual(compact[0].viewId, compact[1].viewId);
    emit({ type: "error", operation: "compactThread", viewId: compact[0].viewId, message: "Устаревший отказ" });
    receive({ id: second, result: {} }); await page.getByRole("status").filter({ hasText: "В другом чате идёт сжатие" }).waitFor();
    assert.equal(await page.locator(".send-button.queue, .send-button.stop").count(), 0);
    start(); end(b, "unrelated");
    await select(a); await page.locator(".task-status-main").filter({ hasText: "Сжимаю контекст" }).waitFor();
    end(a, "compact-turn"); await row(a).getByRole("status").filter({ hasText: "Контекст сжат" }).waitFor();
    assert.equal(await page.getByText("Тестовый отказ сжатия", { exact: false }).count(), 0);
    // A very fast compaction can finish before its start request resolves.
    await editor.fill("/compact"); await editor.press("Enter"); const third = await next(2);
    start(); end(a, "compact-turn"); await row(a).getByRole("status").filter({ hasText: "Контекст сжат" }).waitFor();
    receive({ id: third, result: {} }); await select(b);
    assert.equal(await editor.inputValue(), "Оставить во втором"); assert(await page.locator(".composer .send-button").isEnabled());
    assert.equal(rpc.length, 3); assert.equal(sends.length, 0);
  } finally { bridge.dispose(); }
}
