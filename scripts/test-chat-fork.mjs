import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createRequire } from "node:module";

const { CodexBridge } = createRequire(import.meta.url)("../build/server/codexBridge.js");

export async function testChatFork(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "fork-qa", name: "Копии QA", mode: "local", projectPath: "/fixture/forks" };
  const thread = id => ({ id, name: id, preview: id, updatedAt: 10, createdAt: 10, source: "cli", status: "idle", cwd: profile.projectPath, turns: [] });
  const originals = ["Первый", "Второй", "Третий"], [a, b, c] = originals;
  const bridge = new CodexBridge(profile), events = new EventEmitter(), frames = [], forks = [], sends = [];
  bridge.rpcStream = { writable: true, destroyed: false, write(line) { frames.push(JSON.parse(line)); events.emit("rpc"); return true; }, end() {} };
  let emit, i = 0;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(async raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: originals.filter(id => id.includes(q.searchTerm || "")).map(thread) } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      if (q.type === "sendMessage") sends.push(q);
      if (q.type === "forkThread") {
        forks.push(q);
        try { const result = await bridge.forkThread(q.threadId, q.model); emit({ type: "thread", viewId: q.viewId, result }); }
        catch (e) { emit({ type: "error", operation: "forkThread", viewId: q.viewId, message: e.message }); }
      }
    });
  });
  async function next() {
    while (!frames[i]) await once(events, "rpc", { signal: AbortSignal.timeout(5000) });
    const frame = frames[i++]; assert.equal(frame.method, "thread/fork"); assert.equal(frame.params.threadId, a); return frame.id;
  }
  const finish = (id, name) => bridge.handleLine(JSON.stringify({ id, result: { thread: thread(name) } }));
  const row = id => page.locator(".thread-row").filter({ has: page.getByText(id, { exact: true }) }).locator(".thread-main");
  const title = page.locator(".chat-title h1"), editor = page.locator(".composer textarea");
  const selected = id => title.getByText(id, { exact: true }).waitFor();
  const select = async id => { await row(id).click(); await selected(id); await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor(); };
  const menu = page.getByRole("menuitem", { name: "Копия чата", exact: true });
  const openMenu = () => row(a).press("Shift+F10");
  const feedback = page.locator(".thread-fork-feedback");
  try {
    await page.goto(base); await page.locator(".project-open").click();
    for (const id of originals) { await select(id); await editor.fill("Черновик " + id); }
    await select(b); await openMenu(); await menu.click(); const first = await next();
    await feedback.getByRole("status").getByText(/Создаю копию/).waitFor();
    await openMenu(); assert(await menu.isDisabled()); await page.keyboard.press("Escape"); assert.equal(frames.length, 1);
    await select(c); finish(first, "Первая копия"); await row("Первая копия").waitFor();
    assert.equal(await title.textContent(), c); assert.equal(await editor.inputValue(), "Черновик " + c);
    await feedback.getByRole("button", { name: "Открыть копию" }).click(); await selected("Первая копия");
    assert.equal(await editor.inputValue(), "");
    await select(b); await openMenu(); await menu.click(); const denied = await next();
    bridge.handleLine(JSON.stringify({ id: denied, error: { code: -32000, message: "Тестовый отказ копирования" } }));
    await feedback.getByRole("alert").getByText(/Тестовый отказ/).waitFor();
    emit({ type: "error", operation: "listModels", message: "Другая ошибка" });
    await page.locator(".error-banner").getByText("Другая ошибка").waitFor();
    await feedback.getByRole("button", { name: "Повторить копирование" }).press("Enter"); const retry = await next();
    emit({ type: "error", operation: "forkThread", viewId: forks[1].viewId, message: "Устаревший отказ" });
    finish(retry, "Вторая копия"); await selected("Вторая копия"); assert.equal(await editor.inputValue(), "");
    assert.equal(await page.getByText(/Тестовый отказ копирования|Устаревший отказ/).count(), 0);
    assert(await page.locator(".error-banner").getByText("Другая ошибка").isVisible());
    for (const id of originals) { await select(id); assert.equal(await editor.inputValue(), "Черновик " + id); }
    // A background success remains reachable even where it is not a search match.
    await openMenu(); await menu.click(); const filtered = await next(); await select(b);
    await page.getByPlaceholder("Поиск чатов").fill(c); await row(a).waitFor({ state: "detached" });
    finish(filtered, "Скрытая копия"); await feedback.getByRole("button", { name: "Открыть копию" }).waitFor();
    assert.equal(await row("Скрытая копия").count(), 0); assert.equal(await editor.inputValue(), "Черновик " + b);
    await feedback.getByRole("button", { name: "Открыть копию" }).click(); await selected("Скрытая копия");
    assert.equal(forks.length, 4); assert.equal(sends.length, 0);
  } finally { bridge.dispose(); }
}
