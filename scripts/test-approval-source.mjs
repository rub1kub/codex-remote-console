import assert from "node:assert/strict";

export async function testApprovalSource(page, base, capture) {
  page.setDefaultTimeout(3000);
  const profile = { id: "project", name: "Проект", projectPath: "/fixture/source", mode: "local" };
  const thread = id => ({ id, name: "Чат " + id, preview: "", cwd: profile.projectPath, turns: [], source: "cli",
    createdAt: 10, updatedAt: 10, status: "idle" });
  let emit;
  const replies = [], sends = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/thread-metadata", r => r.fulfill({ json: { threadMetadataByProfile: { [profile.id]: { A: { title: "Заметки" } } }, threadOrders: {} } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false, notifyOnCompletion: false } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => {
    emit = obj => socket.send(JSON.stringify(obj));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: ["A", "B"].map(thread) } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      if (q.type === "sendMessage") {
        sends.push(q.threadId);
        const turn = { id: "run-" + q.threadId };
        emit({ type: "turn", clientTaskId: q.clientTaskId, result: { turn } });
        emit({ type: "notification", message: { method: "turn/started", params: { threadId: q.threadId, turn } } });
      }
      if (q.type === "respondRequest") replies.push([q.requestId, q.result.decision]);
    });
  });
  const editor = page.locator(".composer textarea"), dialog = page.getByRole("dialog", { name: "Запрос подтверждения" });
  async function select(title) {
    await page.locator(".thread-main").filter({ hasText: title }).click();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
    await page.locator(".chat-title h1", { hasText: title }).waitFor();
  }
  async function start(title) {
    await editor.fill(title); await editor.press("Enter");
    await page.locator(".task-status-main").filter({ hasText: "Начинаю задачу" }).waitFor();
  }
  const ask = (id, params) => emit({ type: "notification", message: { id, method: "item/commandExecution/requestApproval",
    params: { cwd: "/fixture/source/subdir", command: "Нейтральное действие", ...params } } });
  // Separate deliberate decisions, not a double click at the same coordinates.
  const decline = () => dialog.getByRole("button", { name: "Отклонить", exact: true }).press("Space");
  const label = name => dialog.locator("dt", { hasText: name }).locator("+ dd");
  await page.goto(base); await page.locator(".project-open").click();
  await select("Заметки"); await start("Проверить отдельный отчёт");
  await select("Чат B"); await editor.fill("Черновик Б");
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 574, height: 414 }); // CSS space at 860×620 and 150% zoom.
  const command = `printf '%s' '${"Q".repeat(180)}'`;
  const reason = `Проверить только формат тестового вывода.\nМетка: ${"R".repeat(180)}`;
  const otherReason = "Объяснение без текста команды";
  ask(14, { threadId: "A", turnId: "run-A", command, reason });
  ask("14", { threadId: "неизвестный-чат", turnId: "другой-ход", command: null, reason: otherReason });
  await dialog.getByText(/ещё 1/).waitFor();
  assert.equal(await label("Чат").textContent(), "Заметки");
  assert.equal(await label("Задача").textContent(), "Проверить отдельный отчёт");
  const reasonText = dialog.getByText(reason, { exact: true });
  const reasonVisible = await reasonText.isVisible();
  await capture?.(dialog, reasonVisible ? "approval-reason-visible" : "approval-reason-missing");
  const controlsFit = await dialog.locator(".approval-modal").evaluate(el => {
    const right = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight);
    return el.scrollWidth <= el.clientWidth + 1 &&
      [...el.querySelectorAll("button")].every(button => button.getBoundingClientRect().right <= right);
  });
  assert.deepEqual({ reasonVisible, controlsFit }, { reasonVisible: true, controlsFit: true },
    "an approval with a long command must show the supplied reason and keep all controls inside the dialog");
  assert.equal(await reasonText.textContent(), reason);
  assert(await reasonText.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "a long reason overflows at 150% zoom");
  assert.equal(await dialog.locator("pre").textContent(), command);
  const accept = dialog.getByRole("button", { name: "Разрешить", exact: true });
  for (let pressed = 0; pressed < 8 && !(await accept.evaluate(el => el === document.activeElement)); pressed++) {
    await page.keyboard.press("Tab");
  }
  assert(await accept.evaluate(el => {
    const box = el.getBoundingClientRect(), modal = el.closest(".approval-modal").getBoundingClientRect();
    return el === document.activeElement && box.top >= modal.top && box.bottom <= modal.bottom;
  }), "Tab does not bring the final decision fully into the visible dialog");
  await capture?.(dialog, "approval-reason-actions");
  await page.keyboard.press("Escape");
  assert(await dialog.isVisible());
  assert.deepEqual(replies, []);
  await dialog.getByText("/fixture/source/subdir", { exact: true }).waitFor(); await decline();
  await dialog.getByText("неизвестный-чат", { exact: true }).waitFor();
  await dialog.getByText("Причина запроса", { exact: true }).waitFor();
  assert.equal(await dialog.getByText(otherReason, { exact: true }).count(), 1);
  assert.equal(await reasonText.count(), 0);
  assert.equal(await label("Задача").count(), 0); await decline();
  ask(15, {}); await dialog.getByText("Сервер не указал чат", { exact: true }).waitFor();
  assert.equal(await dialog.getByText("Причина запроса", { exact: true }).count(), 0); await decline();
  await dialog.waitFor({ state: "detached" });
  await page.setViewportSize(viewport);
  assert.equal(await editor.inputValue(), "Черновик Б");
  emit({ type: "notification", message: { method: "turn/completed", params: { threadId: "A", turn: { id: "run-A", status: "completed" } } } });
  await page.getByText("Задача выполняется в другом чате.", { exact: false }).waitFor({ state: "hidden" });
  await start("Вторая задача");
  await page.keyboard.press("Control+j");
  const row = page.locator(".task-center-item", { hasText: "Вторая задача" });
  const status = text => row.getByText(text, { exact: true }).first().waitFor();
  await status("В работе");
  ask(16, { threadId: "B", turnId: "run-B" }); ask(17, { threadId: "B", turnId: "run-B" });
  await dialog.getByText(/ещё 1/).waitFor();
  assert.equal(await label("Чат").textContent(), "Чат B"); assert.equal(await label("Задача").textContent(), "Вторая задача");
  await status("Ожидает"); await decline();
  await dialog.getByText(/ещё 1/).waitFor({ state: "detached" });
  await status("Ожидает");
  await decline(); await dialog.waitFor({ state: "detached" });
  await status("В работе");
  emit({ type: "notification", message: { method: "item/agentMessage/delta", params: {
    threadId: "B", turnId: "run-B", itemId: "reply", delta: "Продолжаю без команды" } } });
  await page.locator(".task-status-main").getByText("Пишу ответ").waitFor();
  ask(18, { threadId: "A", turnId: "run-A" });
  await dialog.getByText("Заметки", { exact: true }).waitFor();
  await status("В работе"); await decline(); await dialog.waitFor({ state: "detached" });
  await status("В работе");
  emit({ type: "notification", message: { method: "turn/completed", params: { threadId: "B", turn: { id: "run-B", status: "completed" } } } });
  await status("Готово");
  assert.deepEqual(replies, [[14, "decline"], ["14", "decline"], [15, "decline"], [16, "decline"], [17, "decline"], [18, "decline"]]);
  assert.deepEqual(sends, ["A", "B"]);
}
