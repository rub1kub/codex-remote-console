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

export async function testTaskCenterZoom(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "zoom-tasks", name: "Задачи при масштабе", mode: "local", projectPath: "/fixture/tasks" };
  const thread = { id: "zoom-task-chat", name: "Чат задач", cwd: profile.projectPath, source: "cli",
    status: "idle", createdAt: 1, updatedAt: 1, turns: [] };
  const tasks = Array.from({ length: 16 }, (_, index) => ({
    id: `task-${index}`, profileId: profile.id, threadId: thread.id, title: `Задача ${index + 1}`,
    status: index < 13 ? "completed" : "failed", unread: index >= 13,
    createdAt: 1, updatedAt: index + 2, completedAt: index + 2,
  }));
  await page.addInitScript(records => localStorage.setItem("codex-remote-workspace-state", JSON.stringify({
    version: 1, data: { tasks: records, drafts: {}, openTabs: [], activeChatKey: null },
  })), tasks);
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  const operations = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
    if (["readThread", "sendMessage"].includes(request.type)) operations.push(request.type);
  }));

  await page.goto(base);
  await page.locator(".project-open").click();
  await page.locator(`[data-thread-id="${thread.id}"] .thread-main`).click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  const editor = page.locator(".composer textarea"), draft = "Черновик переживает смену масштаба";
  await editor.fill(draft);
  const opener = page.getByTitle("Центр задач", { exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Центр задач", exact: true });
  const tabs = dialog.getByRole("tab"), results = dialog.getByRole("tabpanel");
  const tab = name => dialog.getByRole("tab", { name, exact: true });
  const measure = () => tabs.evaluateAll(items => items.map(button => {
    const range = document.createRange();
    range.selectNodeContents(button);
    const outer = button.getBoundingClientRect(), text = range.getBoundingClientRect();
    return { label: button.textContent, row: Math.round(outer.top),
      overflow: Math.max(outer.left - text.left, text.right - outer.right, outer.top - text.top, text.bottom - outer.bottom) };
  }));
  const isFocused = locator => locator.evaluate(el => el === document.activeElement);
  await tab("Все 16").waitFor();
  assert.equal(new Set((await measure()).map(button => button.row)).size, 1, "Filters should stay on one row at normal size");
  // Effective CSS viewport of the 860×620 Electron window at 300%.
  await page.setViewportSize({ width: 287, height: 207 });
  await tab("Все 16").focus();
  await page.keyboard.press("End");
  assert(await isFocused(tab("Готово 13")));
  const zoomed = await measure();
  await capture?.(dialog, "s186-task-filters-300");
  assert.deepEqual(zoomed.filter(button => button.overflow > 1), [], "Filter labels must fit inside their buttons at 300%");
  assert.equal(new Set(zoomed.map(button => button.row)).size, 2);

  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  assert(await isFocused(tab("В работе 0")));
  const emptyHeading = results.getByText("В этом фильтре задач нет", { exact: true });
  await emptyHeading.waitFor();
  for (const label of [emptyHeading, results.getByText("Выберите другой статус.", { exact: true })]) {
    assert(await label.evaluate(el => {
      const text = el.getBoundingClientRect(), panel = el.closest('[role="tabpanel"]');
      const top = panel.getBoundingClientRect().top + panel.clientTop;
      return text.top >= top - 1 && text.bottom <= Math.min(innerHeight, top + panel.clientHeight) + 1;
    }), "Both lines of the empty state must be visible without scrolling");
  }
  await capture?.(dialog, "s186-task-filter-empty-300");
  await page.keyboard.press("Tab");
  assert(await isFocused(results));
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("ArrowRight");
  assert(await isFocused(tab("Внимание 3")));
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  assert(await isFocused(results.locator(".task-center-item").first()));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert(await isFocused(opener));
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(operations, ["readThread"]);
}
