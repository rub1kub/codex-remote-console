import assert from "node:assert/strict";

export async function testChatSteps(page, base, capture) {
  page.setDefaultTimeout(5000);
  const profile = { id: "steps", name: "Шаги QA", mode: "local", projectPath: "/fixture/steps" };
  const historical = "Старая задача", prompt = "Текущая задача", draft = "Неотправленный черновик";
  const user = (id, text) => ({ id, type: "userMessage", content: [{ type: "text", text }] });
  const command = (id, text) => ({ id, type: "commandExecution", command: text });
  const thread = { id: "steps-thread", name: "Проверка хода работы", cwd: profile.projectPath, source: "cli",
    updatedAt: 1, createdAt: 1, turns: [{ id: "steps-old", status: "completed", items: [
      user("old-prompt", historical), command("old-step", "Старый шаг"), { id: "old-answer", type: "agentMessage", text: "Старый ответ" },
    ] }] };
  const sends = [];
  const turn = { id: "steps-live" };
  let emit;
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, showTaskTimer: false, notifyOnCompletion: false, animations: false,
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
        emit({ type: "turn", clientTaskId: request.clientTaskId, result: { turn } });
        event("turn/started", { turn });
      }
    });
  });
  const event = (method, extra) => emit({ type: "notification", message: { method, params: { threadId: thread.id, turnId: turn.id, ...extra } } });

  await page.goto(base);
  await page.locator(".project-open").click();
  await page.locator(".thread-main").filter({ hasText: thread.name }).click();
  const transcript = page.getByRole("region", { name: "История чата" });
  const group = prompt => transcript.locator(".turn-group").filter({ has: page.getByText(prompt, { exact: true }) });
  const old = group(historical), live = group(prompt);
  const editor = page.locator(".composer textarea"), badge = page.locator(".chat .task-status-main");
  await old.getByText("Старый ответ", { exact: true }).waitFor();
  await editor.fill(prompt); await editor.press("Enter");
  await badge.getByText("Начинаю задачу", { exact: true }).waitFor();
  await editor.fill(draft);
  const plan = { id: "live-plan", type: "plan", text: "Текущий план" };
  const step = command("live-step", "Синтетический шаг");
  event("item/completed", { item: plan });
  event("item/started", { item: step });
  const toggle = block => block.locator(".steps-toggle");
  const list = block => block.locator(".steps-list");
  await toggle(live).waitFor();

  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Accessibility.enable");
  const { root } = await devtools.send("DOM.getDocument");
  const problems = [];
  async function check(block, snapshot, expanded, keepFocus = false) {
    const { nodeIds } = await devtools.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: ".steps-toggle" });
    assert.equal(nodeIds.length, 2, "Fixture must have separate old and live groups");
    const { nodes: [node] } = await devtools.send("Accessibility.getPartialAXTree", {
      nodeId: nodeIds[block === old ? 0 : 1], fetchRelatives: false,
    });
    const state = node.properties?.find(field => field.name === "expanded")?.value.value;
    const visible = await list(block).isVisible();
    const focused = await toggle(block).evaluate(button => button === document.activeElement && button.matches(":focus-visible"));
    if (node.role?.value !== "button" || state !== expanded || visible !== expanded || (keepFocus && !focused)) {
      problems.push(`${snapshot}: AX expanded=${String(state)}, visible=${visible}, keyboard focus=${focused}`);
    }
  }
  await check(old, "old closed", false);
  await toggle(old).press("Space");
  await list(old).getByText("Старый шаг", { exact: true }).waitFor();
  await check(old, "old open by Space", true, true);
  await check(live, "live closed", false);
  await toggle(live).press("Enter");
  await list(live).getByText("Синтетический шаг", { exact: true }).waitFor();
  await check(live, "live open by Enter", true, true);
  const imageLabel = await toggle(live).getAttribute("aria-expanded") ? "fixed" : "before";
  await capture?.(live.locator(".steps-summary"), `s204-01-live-open-${imageLabel}`);

  event("item/commandExecution/outputDelta", { itemId: step.id, delta: "\n\nЧасть 1" });
  event("item/commandExecution/outputDelta", { itemId: step.id, delta: " и часть 2" });
  await list(live).getByText("Синтетический шаг · Часть 1 и часть 2", { exact: true }).waitFor();
  await check(live, "two deltas for one command", true, true);
  event("item/completed", { item: { id: "live-change", type: "fileChange", changes: [{ path: "test.txt", operation: "update" }] } });
  await badge.getByText("Обновляю файлы", { exact: true }).waitFor();
  await check(live, "another step arrived", true, true);
  // On the old build, reopen once so the answer transition is tested independently.
  if (!await list(live).isVisible()) await toggle(live).press("Enter");
  event("item/agentMessage/delta", { itemId: "live-answer", delta: "Итоговый ответ" });
  await live.getByText("Итоговый ответ", { exact: true }).waitFor();
  await check(live, "answer arrived", true, true);
  await capture?.(live, `s204-02-live-after-answer-${imageLabel}`);

  event("turn/completed", { turn: { ...turn, status: "completed", durationMs: 1800 } });
  await badge.getByText("Codex закончил", { exact: true }).waitFor();
  await check(live, "turn completed", true, true);
  await check(old, "old still open", true);
  if (!await list(live).isVisible()) await toggle(live).press("Enter");
  for (const text of [plan.text, "Синтетический шаг · Часть 1 и часть 2", "Итоговый ответ"]) {
    assert.equal(await live.getByText(text, { exact: true }).count(), 1, `Duplicate or missing: ${text}`);
  }
  await toggle(live).press("Space");
  await check(live, "live closed by Space", false, true);
  assert.equal(await editor.inputValue(), draft);
  assert.equal(sends.length, 1);
  await devtools.detach();
  assert.deepEqual(problems, []);
}
