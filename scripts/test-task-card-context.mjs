import assert from "node:assert/strict";

export async function testTaskCardContext(page, base, capture) {
  page.setDefaultTimeout(5000);
  const profile = { id: "task-context", name: "Проверка задач", mode: "local", projectPath: "/fixture/task-context" };
  const other = { id: "task-context-other", name: "Второй проект", mode: "local", projectPath: "/fixture/other" };
  const thread = (id, name, marker) => ({ id, name, cwd: profile.projectPath, source: "cli", status: "idle",
    updatedAt: 1, createdAt: 1, turns: [{ id: `turn-${id}`, status: "completed", items: [
      { id: `msg-${id}`, type: "agentMessage", text: marker },
    ] }] });
  const payment = thread("payment", "Модуль оплаты", "История оплаты");
  const catalog = thread("catalog", "Модуль каталога", "История каталога");
  const finished = 1_798_000_020_000;
  const task = (source, updatedAt) => ({ id: `task-${source.id}`, profileId: profile.id, threadId: source.id,
    title: "Проверь тесты", status: "completed", createdAt: 1, updatedAt, completedAt: updatedAt,
    summary: "Проверка завершена. Все тесты прошли.", metrics: { durationMs: 3000, totalTokens: 128 }, unread: false });
  const key = "codex-remote-workspace-state";
  await page.addInitScript(({ key, data }) => localStorage.setItem(key, JSON.stringify({ version: 1, data })), { key, data: {
    tasks: [task(payment, finished + 1000), task(catalog, finished), { ...task(catalog, finished),
      id: "task-other", profileId: other.id, status: "failed", title: "Другой результат", chatTitle: "Чат второго проекта" }],
    openTabs: [], activeChatKey: null, drafts: {
      [`${profile.id}:${payment.id}`]: { text: "Черновик оплаты", updatedAt: 3 },
      [`${profile.id}:${catalog.id}`]: { text: "Черновик каталога", updatedAt: 3 },
    },
  } });
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile, other] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false, notifyOnCompletion: false,
  } } }));
  await page.route("**/api/project/checkpoint", route => route.fulfill({ json: {} }));
  const destinations = [], sends = [];
  let finishTurn;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile, viewId: request.viewId });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [payment, catalog] } });
    if (request.type === "readThread") {
      destinations.push(request.threadId);
      emit({ type: "thread", viewId: request.viewId, result: { thread: request.threadId === payment.id ? payment : catalog } });
    }
    if (request.type === "sendMessage") {
      sends.push(request);
      const turn = { id: "new-task-turn", status: "inProgress" };
      const event = (method, status) => emit({ type: "notification", message: { method, params: {
        threadId: request.threadId, turn: { ...turn, status },
      } } });
      finishTurn = () => event("turn/completed", "completed");
      emit({ type: "turn", clientTaskId: request.clientTaskId, result: { turn } });
      event("turn/started", "inProgress");
    }
  }));

  await page.goto(base);
  await page.getByRole("button", { name: `Подключить «${profile.name}»`, exact: true }).click();
  await page.locator(".thread-main").filter({ hasText: catalog.name }).waitFor();
  const opener = page.getByTitle("Центр задач", { exact: true });
  const center = page.getByRole("dialog", { name: "Центр задач", exact: true });
  const tab = name => center.getByRole("tab", { name, exact: true });
  const result = center.getByRole("tabpanel");
  const card = name => result.getByRole("button", { name });
  const editor = page.locator(".composer textarea");

  await opener.click();
  await tab("Готово 2").click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const catalogCard = card(/Проверь тесты.*Модуль каталога/);
  const paymentCard = card(/Проверь тесты.*Модуль оплаты/);
  const hasContext = await catalogCard.count() === 1 && await paymentCard.count() === 1;
  await capture?.(center, `s214-01-task-cards-${hasContext ? "fixed" : "before"}`);
  assert(hasContext, `The cards need distinct chat names before activation: ${await result.ariaSnapshot()}`);
  assert.match(await catalogCard.innerText(), /Модуль каталога/);
  assert.match(await paymentCard.innerText(), /Модуль оплаты/);
  assert(await catalogCard.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
  assert.deepEqual(destinations, []);
  await page.keyboard.press("Enter");
  await page.getByText("История каталога", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Черновик каталога");

  await opener.click();
  await tab("Внимание 1").click();
  const otherCard = card(/Другой результат.*Чат второго проекта/);
  assert.match(await otherCard.innerText(), /Второй проект/);
  assert.doesNotMatch(await otherCard.innerText(), /Модуль каталога/);
  await tab("Готово 2").click();
  await paymentCard.click();
  await page.getByText("История оплаты", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Черновик оплаты");
  assert.deepEqual(destinations, [catalog.id, payment.id]);
  assert.deepEqual(sends, []);

  // Title snapshots must also be captured for work created by the actual composer.
  const newTask = "Проверка сохранённой подписи";
  await editor.fill(newTask);
  await editor.press("Enter");
  await page.locator(".task-status-main").getByText("Начинаю задачу", { exact: true }).waitFor();
  finishTurn();
  await page.waitForFunction(({ key, newTask, name }) => JSON.parse(localStorage.getItem(key))?.data?.tasks?.some(
    task => task.title === newTask && task.chatTitle === name && task.status === "completed"
  ), { key, newTask, name: payment.name });
  assert.deepEqual(sends.map(request => [request.threadId, request.text]), [[payment.id, newTask]]);
}
