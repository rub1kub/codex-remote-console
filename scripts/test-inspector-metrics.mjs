import assert from "node:assert/strict";

export async function testInspectorMetrics(page, base, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 860, height: 620 });
  const profile = { id: "inspector-metrics", mode: "local", name: "Проект QA", projectPath: "/fixture/metrics" };
  const thread = { id: "metrics", name: "Два ответа", cwd: profile.projectPath, source: "cli", createdAt: 1, updatedAt: 1, turns: [] };
  let transport, sent = 0;
  const emit = payload => transport.send(JSON.stringify(payload));
  const event = (method, n, extra) => emit({ type: "notification", message: {
    method, params: { threadId: thread.id, turnId: `turn-${n}`, ...extra }
  } });
  const tokens = (n, totalTokens) => event("thread/tokenUsage/updated", n, { tokenUsage: { last: { totalTokens } } });
  const item = (n, value) => event("item/completed", n, { item: value });
  const finish = n => event("turn/completed", n, { turn: { id: `turn-${n}`, status: "completed" } });
  const command = (id, command) => ({ id, type: "commandExecution", command, exitCode: 0 });
  const files = (id, ...paths) => ({ id, type: "fileChange", changes: paths.map(path => ({ path, operation: "update" })) });
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "dark", enterToSend: true, animations: false, autoRefreshHistory: false,
    autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => {
    transport = socket;
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
      if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
      if (request.type === "sendMessage") {
        const n = ++sent, turn = { id: `turn-${n}` };
        emit({ type: "turn", clientTaskId: request.clientTaskId, result: { turn } });
        event("turn/started", n, { turn });
        event("item/agentMessage/delta", n, { itemId: `answer-${n}`, delta: `Синтетический ответ ${n}` });
      }
    });
  });
  const shell = page.locator(".app-shell"), editor = page.locator(".composer textarea");
  const panel = page.getByRole("complementary", { name: "Детали текущей задачи", exact: true });
  const counters = panel.locator(".inspector-metrics strong");
  async function send(n) {
    await editor.fill(`Тестовая задача ${n}`); await editor.press("Enter");
    await shell.getByText(`Синтетический ответ ${n}`, { exact: true }).waitFor();
  }
  const values = () => counters.allTextContents();
  const animated = panel.getByText("Выполняется", { exact: true });
  const settled = panel.getByText("Завершено", { exact: true });

  await page.goto(base); await page.locator(".project-open").click(); await page.locator(".thread-main").click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений", exact: true }).waitFor();
  await send(1);
  await page.getByRole("button", { name: "Открыть детали задачи", exact: true }).click();
  item(1, command("cmd-1", "echo qa")); item(1, files("file-1", "alpha.txt")); tokens(1, 731); finish(1);
  await settled.waitFor();
  assert.deepEqual(await values(), ["1", "0", "1", "731"]);
  assert(await panel.getByRole("button", { name: /alpha\.txt/ }).isVisible());

  await send(2); await animated.waitFor();
  tokens(2, 29);
  await counters.last().filter({ hasText: /^29$/ }).waitFor();
  const newTurn = await values();
  await capture?.(shell, `s238-inspector-next-${newTurn[0] === "0" ? "fixed" : "before"}`);
  assert.deepEqual(newTurn, ["0", "0", "0", "29"], "New turn inherits the files or commands of the old turn");
  assert.equal(await panel.getByRole("button", { name: /alpha\.txt/ }).count(), 0);

  const stop = panel.getByRole("button", { name: "Остановить задачу", exact: true });
  const darkStop = () => stop.evaluate(el => {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    context.fillStyle = getComputedStyle(el).getPropertyValue("--chat-bg").trim();
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(el).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)].every(channel => channel < 128);
  });
  assert(await darkStop(), "Stop uses a light background in dark mode");
  await stop.hover(); assert(await darkStop(), "Hover gives Stop a light background in dark mode");
  await page.mouse.move(8, 8);

  // A delayed item from the old turn must not count. The new turn's own
  // items must appear immediately, not only after turn/completed.
  item(1, files("late-file", "late.txt"));
  item(2, command("cmd-2", "npm test")); item(2, files("file-2", "beta.txt", "gamma.txt")); tokens(2, 37);
  await counters.last().filter({ hasText: /^37$/ }).waitFor();
  assert.deepEqual(await values(), ["2", "1", "1", "37"]);
  assert.equal(await panel.getByRole("button", { name: /beta\.txt|gamma\.txt/ }).count(), 2);

  for (const [width, height] of [[860, 620], [430, 430]]) {
    await page.setViewportSize({ width, height });
    const layout = await panel.evaluate(el => {
      const textRect = element => {
        const range = document.createRange(); range.selectNodeContents(element);
        return range.getBoundingClientRect();
      };
      const pairs = [...el.querySelectorAll(".inspector-metrics > div, .inspector-status > div")].map(row => {
        const [label, value] = [...row.children].map(textRect);
        return Math.max(value.left - label.right, value.top - label.bottom);
      });
      return { separated: pairs.every(gap => gap >= 2), noHorizontalScroll: el.scrollWidth <= el.clientWidth + 1 };
    });
    assert.deepEqual(layout, { separated: true, noHorizontalScroll: true }, `Inspector metrics at ${width}px`);
    await capture?.(shell, `s238-inspector-metrics-${width}-fixed`);
  }
  finish(2); await settled.waitFor();
  assert.deepEqual(await values(), ["2", "1", "1", "37"]);
  assert.equal(await panel.getByRole("button", { name: /beta\.txt|gamma\.txt/ }).count(), 2);
  assert.equal(await panel.getByRole("button", { name: /alpha\.txt|late\.txt/ }).count(), 0);
  assert.equal(sent, 2);
}
