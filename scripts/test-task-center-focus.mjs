import assert from "node:assert/strict";

export async function testTaskCenterFocus(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "focus-project", name: "Тест задач", mode: "local", projectPath: "/fixture/tasks" };
  const thread = { id: "focus-chat", name: "Ход задачи", cwd: profile.projectPath, turns: [], source: "cli",
    status: "idle", createdAt: 1, updatedAt: 1 };
  const sends = [];
  let emit;
  const event = (method, turn) => emit({ type: "notification", message: { method, params: { threadId: thread.id, turn } } });
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false, notifyOnCompletion: false,
  } } }));
  await page.route("**/api/project/checkpoint", route => route.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
      if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
      if (request.type === "sendMessage") {
        sends.push(request);
        const turn = { id: `run-${sends.length}` };
        emit({ type: "turn", clientTaskId: request.clientTaskId, result: { turn } });
        event("turn/started", turn);
      }
    });
  });

  const opener = page.getByTitle("Центр задач", { exact: true });
  const editor = page.locator(".composer textarea");
  const dialog = page.getByRole("dialog", { name: "Центр задач", exact: true });
  const result = dialog.getByRole("tabpanel");
  const tab = name => dialog.getByRole("tab", { name });
  const isFocused = locator => locator.evaluate(el => el === document.activeElement);
  async function start(title, draft) {
    await editor.fill(title);
    await editor.press("Enter");
    await page.locator(".task-status-main").getByText("Начинаю задачу", { exact: true }).waitFor();
    await editor.fill(draft);
    await opener.click();
    await dialog.waitFor();
  }
  async function close() {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert(await isFocused(opener));
  }

  await page.goto(base);
  await page.getByRole("button", { name: "Подключить «Тест задач»", exact: true }).click();
  await page.locator(".thread-main").filter({ hasText: thread.name }).click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();

  await start("Сверить итог", "Следующий вопрос остаётся в черновике");
  const first = result.locator(".task-center-item", { hasText: "Сверить итог" });
  await tab(/^В работе 1$/).click();
  await page.keyboard.press("Tab");
  assert(await isFocused(first), "Tab did not enter the running task card");
  event("turn/completed", { id: "run-1", status: "completed" });
  await result.getByText("В этом фильтре задач нет", { exact: true }).waitFor();
  const running = tab(/^В работе 0$/);
  assert.equal(await running.getAttribute("aria-selected"), "true");
  assert(await isFocused(running), "Completing the focused task lost the current filter's keyboard focus");
  assert(await running.evaluate(el => el.matches(":focus-visible")), "The restored keyboard focus is not visible");
  await capture?.(dialog, "s151-task-filter-focus");
  await page.keyboard.press("End");
  await first.getByText("Готово", { exact: true }).waitFor();
  await page.keyboard.press("Tab");
  assert(await isFocused(first), "Keyboard could not reach the same card under Completed");
  await close();
  assert.equal(await editor.inputValue(), "Следующий вопрос остаётся в черновике");

  await start("Проверить второй итог", "Другой черновик");
  const second = result.locator(".task-center-item", { hasText: "Проверить второй итог" });
  await tab(/^Все 2$/).click();
  await page.keyboard.press("Tab");
  assert(await isFocused(second));
  event("turn/completed", { id: "run-2", status: "completed" });
  await second.getByText("Готово", { exact: true }).waitFor();
  assert(await isFocused(second), "An update moved focus even though its card stayed visible");
  await close();
  assert.equal(await editor.inputValue(), "Другой черновик");
  assert.deepEqual(sends.map(request => request.threadId), [thread.id, thread.id]);
}
