import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testChatSearch(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "search-qa", name: "Поиск QA", mode: "local", projectPath: "/fixture/search" };
  const thread = id => ({ id, name: id, preview: id, updatedAt: 10, createdAt: 10, source: "cli", cwd: profile.projectPath, turns: [] });
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/thread-metadata", r => r.fulfill({ json: { threadMetadataByProfile: { [profile.id]: { alias: { title: "Заметки" } } }, threadOrders: {} } }));
  const events = new EventEmitter(), requests = [], sent = [];
  let emit;
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      if (q.type === "listThreads") { requests.push(q); events.emit("request"); }
      if (q.type === "sendMessage") sent.push(q);
    });
  });
  let i = 0;
  async function next(term, archived = false) {
    while (!requests[i]) await once(events, "request", { signal: AbortSignal.timeout(5000) });
    const q = requests[i++]; assert.equal(q.searchTerm, term); assert.equal(q.archived, archived);
    return q;
  }
  const reply = (q, ids) => emit({ type: "threads", viewId: q.viewId, result: { data: ids.map(thread) } });
  const reject = (q, message) => emit({ type: "error", operation: "listThreads", viewId: q.viewId, message });
  const list = page.locator(".thread-list"), rows = list.locator(".thread-main"), row = text => rows.filter({ hasText: text });
  const search = page.getByPlaceholder("Поиск чатов"), editor = page.locator(".composer textarea");
  await page.goto(base); await page.locator(".project-open").click();
  reply(await next(""), ["Первый", "alias"]); await row("Первый").click();
  await page.locator(".chat-title h1", { hasText: "Первый" }).waitFor(); await editor.fill("Не терять ввод");
  await search.fill("прошлый"); const old = await next("прошлый");
  reply(old, ["Первое совпадение"]); await row("Первое совпадение").waitFor();
  await search.fill("другой"); const pending = await next("другой");
  await list.getByRole("status").getByText("Ищу чаты…").waitFor(); assert.equal(await rows.count(), 0);
  emit({ type: "notification", message: { method: "thread/started", params: { thread: thread("Посторонний чат") } } });
  reject(pending, "Тестовый отказ поиска");
  await list.getByRole("alert").filter({ hasText: "Тестовый отказ поиска" }).waitFor();
  assert.equal(await rows.count(), 0); assert.equal(await page.getByText("По этому запросу чаты не найдены.").count(), 0);
  assert.equal(await page.locator(".error-banner").count(), 0);
  emit({ type: "error", message: "Другая ошибка проекта", operation: "listModels" });
  await page.locator(".error-banner").getByText("Другая ошибка проекта").waitFor();
  await list.getByRole("button", { name: "Повторить загрузку" }).press("Enter");
  const retry = await next("другой"); assert.notEqual(retry.viewId, pending.viewId);
  assert(await search.evaluate(el => el === document.activeElement));
  reply(pending, ["Устаревший ответ"]); reject(old, "Устаревший отказ"); reply(retry, []);
  await list.getByText("По этому запросу чаты не найдены.").waitFor();
  assert.equal(await list.getByRole("alert").count(), 0); assert.equal(await rows.count(), 0);
  assert(await page.locator(".error-banner").getByText("Другая ошибка проекта").isVisible());
  await search.fill("замет"); const alias = await next("замет"); reply(alias, []);
  await row("Заметки").waitFor();
  await page.getByRole("button", { name: "Открыть архив" }).click();
  const archiveIndex = await next("", true), archive = await next("замет", true);
  await list.getByRole("status").waitFor(); assert.equal(await rows.count(), 0);
  await page.getByRole("button", { name: "Показать активные чаты" }).click();
  const activeIndex = await next(""), active = await next("замет");
  reply(activeIndex, ["Первый", "alias"]); reply(active, []); await row("Заметки").waitFor();
  reply(archiveIndex, ["Архивный"]); reject(archive, "Отказ в архиве");
  await search.fill(""); reply(await next(""), ["Первый", "alias"]); await row("Первый").waitFor();
  assert.equal(await rows.count(), 2); assert.equal(await list.getByRole("alert").count(), 0);
  assert.equal(await page.locator(".chat-title h1").textContent(), "Первый"); assert.equal(await editor.inputValue(), "Не терять ввод");
  assert.equal(sent.length, 0);
}
