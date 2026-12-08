import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testHistoryPageFocus(page, base) {
  page.setDefaultTimeout(4500);
  const profile = { id: "history-focus", name: "Чтение QA", mode: "local", projectPath: "/fixture/history-focus" };
  const chats = ["Чтение А", "Чтение Б"].map((name, i) => ({
    id: "reader-" + i, name, cwd: profile.projectPath, createdAt: 1, updatedAt: 2 - i, source: "cli", status: "idle",
  }));
  const turns = (id, from, count) => Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return { id: id + "-turn-" + n, status: "completed", items: [
      { type: "userMessage", id: id + "-user-" + n, content: [{ type: "text", text: "Вопрос " + n }] },
      { type: "agentMessage", id: id + "-assistant-" + n, text: "Ответ " + n },
    ] };
  });
  const historyRequests = [], sends = [], events = new EventEmitter();
  let emit;
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: chats } });
      if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: {
        thread: { ...chats.find(chat => chat.id === request.threadId), turns: turns(request.threadId, 9, 20) },
        nextCursor: "earlier-" + request.threadId,
      } });
      if (request.type === "olderTurns") { historyRequests.push(request); events.emit("page", request); }
      if (request.type === "sendMessage") sends.push(request);
    });
  });
  await page.goto(base);
  await page.locator(".project-open").click();
  const history = page.getByRole("region", { name: "История чата" }), editor = page.locator(".composer textarea");
  const earlier = history.locator(".history-earlier");
  const issues = [];
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const scroll = () => history.evaluate(el => el.scrollTop);
  const anchor = history.getByText("Вопрос 9", { exact: true });
  const y = async () => (await anchor.boundingBox()).y;
  async function select(chat, draft) {
    await page.locator(".thread-main").filter({ hasText: chat.name }).click();
    await history.getByText("Ответ 28", { exact: true }).waitFor();
    await editor.fill(draft);
  }
  async function start() {
    await history.focus();
    await page.keyboard.press("Home");
    await page.waitForFunction(() => document.querySelector(".messages").scrollTop <= 1);
    await page.keyboard.press("Tab");
    assert(await focused(earlier), "Tab did not reach the history control");
    const request = once(events, "page", { signal: AbortSignal.timeout(4500) });
    await page.keyboard.press("Enter");
    return (await request)[0];
  }
  const reply = (request, nextCursor) => emit({ type: "olderTurns", threadId: request.threadId, viewId: request.viewId,
    result: { turns: turns(request.threadId, 1, 8), nextCursor } });
  const hasOlderText = () => history.getByText("Вопрос 1", { exact: true }).waitFor({ state: "attached" });

  const draftA = "Набросок первого чата";
  await select(chats[0], draftA);
  const request = await start();
  await history.getByRole("button", { name: "Загружаю историю…", exact: true }).waitFor();
  assert(await earlier.isDisabled());
  if (!await focused(earlier)) issues.push("The pending button lost focus");
  await page.keyboard.press("Enter");
  const before = await y();
  reply(request, null); await hasOlderText();
  await earlier.waitFor({ state: "detached" });
  assert(Math.abs(await y() - before) <= 1, "The reading anchor moved");
  if (!await focused(history)) issues.push("Focus was not handed to the transcript after the final page");
  const scrolled = await scroll();
  assert(scrolled > 100, "The fixture has no earlier content to reach");
  await page.keyboard.press("PageUp");
  const moved = await page.waitForFunction(old => document.querySelector(".messages").scrollTop < old - 10, scrolled, { timeout: 1000 })
    .then(() => true, error => { if (error.name !== "TimeoutError") throw error; return false; });
  if (!moved) issues.push("PageUp did not scroll the history");
  await page.keyboard.press("Home");
  const reached = await page.waitForFunction(() => document.querySelector(".messages").scrollTop <= 1, undefined, { timeout: 1000 })
    .then(() => true, error => { if (error.name !== "TimeoutError") throw error; return false; });
  if (!reached) issues.push("Home did not reach the first message");
  assert.equal(await editor.inputValue(), draftA);

  const draftB = "Набросок второго чата";
  await select(chats[1], draftB);
  const second = await start();
  await editor.evaluate(el => { el.focus(); el.setSelectionRange(8, 8); });
  reply(second, "continue-" + second.threadId); await hasOlderText();
  await history.getByRole("button", { name: "Предыдущие сообщения", exact: true }).waitFor({ state: "attached" });
  assert(await focused(editor), "A late page stole focus from the composer");
  assert.equal(await editor.evaluate(el => el.selectionStart), 8);
  assert.equal(await editor.inputValue(), draftB);
  assert.deepEqual(historyRequests.map(q => [q.threadId, q.cursor]), chats.map(chat => [chat.id, "earlier-" + chat.id]));
  assert.deepEqual(sends, []);
  assert.deepEqual(issues, []);

  await page.locator('.composer input[type="file"]').setInputFiles({
    name: "история.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic draft attachment"),
  });
  const attachment = page.locator(".attachment-chip").filter({ hasText: "история.txt" });
  await attachment.waitFor();
  await start();
  await history.getByRole("button", { name: "Загружаю историю…", exact: true }).waitFor();
  // The CLI exited before it could return the page. The loopback socket remains open.
  emit({ type: "connection", status: "idle" });
  const reconnect = page.locator(".reconnect-banner").getByText(/Соединение потеряно/);
  await reconnect.waitFor();
  await reconnect.waitFor({ state: "detached" });
  await history.getByRole("button", { name: "Предыдущие сообщения", exact: true }).waitFor();
  assert(await focused(history), "Reconnect lost reading focus when it removed the pending button");
  assert.equal(await editor.inputValue(), draftB);
  assert.equal(await attachment.count(), 1);
  assert.equal(historyRequests.length, 3, "Reconnect must not silently replay a page request");
  await page.keyboard.press("Home");
  await page.waitForFunction(() => document.querySelector(".messages").scrollTop <= 1);
  await page.keyboard.press("Tab");
  assert(await focused(earlier), "The restored transcript could not reach Earlier messages");
  const retried = once(events, "page", { signal: AbortSignal.timeout(4500) });
  await page.keyboard.press("Enter");
  const [afterReconnect] = await retried;
  assert.equal(afterReconnect.threadId, chats[1].id);
  assert.equal(afterReconnect.cursor, "earlier-" + chats[1].id);
  reply(afterReconnect, null); await hasOlderText();
  assert.equal(await history.locator(".turn-group").count(), 28);
  assert.deepEqual(sends, []);
}
