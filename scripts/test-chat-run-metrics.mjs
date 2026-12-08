import assert from "node:assert/strict";
import { testStreamSelection } from "./test-stream-selection.mjs";

export async function testChatRunMetrics(page, base) {
  page.setDefaultTimeout(5000);
  const profiles = ["Alpha", "Beta"].map(id => ({ id, name: id, projectPath: "/fixture/" + id, mode: "local" }));
  const thread = id => ({ id, name: id, preview: id, cwd: "/fixture", updatedAt: 10, createdAt: 10, source: "cli", turns: [] });
  const requests = [];
  const turns = new Map();
  await page.addInitScript(() => {
    window.taskNotices = [];
    window.Notification = class {
      static permission = "granted";
      constructor(title, { body }) { window.taskNotices.push({ title, body }); }
    };
  });
  let emit;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  let preferences = { autoCheckUpdates: false, autoCheckAppUpdates: false, showTaskTimer: true, notifyOnCompletion: true };
  await page.route("**/api/preferences", r => {
    if (r.request().method() !== "GET") preferences = { ...preferences, ...r.request().postDataJSON() };
    return r.fulfill({ json: { preferences } });
  });
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile: profiles.find(p => p.id === q.profileId) });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: ["First", "Second"].map(thread) } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      if (q.type === "sendMessage") {
        requests.push(q); const turn = { id: "run-" + requests.length };
        turns.set(q.threadId, turn.id);
        emit({ type: "turn", clientTaskId: q.clientTaskId, result: { turn } });
        emit({ type: "notification", message: { method: "turn/started", params: { threadId: q.threadId, turn } } });
      }
    });
  });
  const event = (method, threadId, extra) => emit({ type: "notification", message: { method,
    params: { threadId, turnId: turns.get(threadId), ...extra } } });
  const usage = (id, total) => event("thread/tokenUsage/updated", id, { tokenUsage: { last: { totalTokens: total } } });
  const complete = (id, durationMs) => event("turn/completed", id, { turn: { id: turns.get(id), status: "completed", durationMs } });
  const select = async id => {
    await page.locator(".thread-main").filter({ hasText: id }).click();
    await page.locator(".chat-title h1", { hasText: id }).waitFor();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  };
  const run = async title => {
    const composer = page.locator(".composer textarea"); await composer.fill(title);
    await composer.press("Enter");
    await page.locator(".task-status-main").filter({ hasText: "Начинаю задачу" }).waitFor();
  };
  const panel = page.getByRole("dialog", { name: "Ход работы" });
  const open = async () => {
    await page.getByRole("button", { name: "Команды", exact: true }).click();
    await page.getByPlaceholder("Что сделать?").fill("Ход работы");
    await page.locator(".command-item").filter({ has: page.getByText("Ход работы", { exact: true }) }).click();
    await panel.waitFor();
  };
  const close = () => panel.getByRole("button", { name: "Закрыть ход работы" }).click();
  async function setOption(name, enabled) {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Настройки" });
    await settings.getByRole("button", { name: "Поведение", exact: true }).click();
    await settings.getByRole("checkbox", { name }).setChecked(enabled);
    await settings.getByRole("button", { name: "Закрыть настройки" }).click();
  }
  const setTimer = enabled => setOption("Показывать время задачи", enabled);
  const badgeIssues = [], outcomeColors = new Map();
  async function checkBadge(root, phase, label, icon, surface) {
    const head = root.locator(".task-status-main");
    const title = await head.locator("span").textContent();
    const glyph = await head.locator("svg").evaluate(el => ({
      shape: [...el.classList].find(name => name.startsWith("lucide-")),
      color: getComputedStyle(el).color,
    }));
    if (title !== label || glyph.shape !== "lucide-" + icon) {
      badgeIssues.push(`${surface} ${phase}: ${title}, ${glyph.shape}`);
    }
    if (surface === "timeline") outcomeColors.set(phase, glyph.color);
  }
  async function metrics(time, tokens, status) {
    const metric = label => panel.locator(".timeline-metrics > div").filter({ has: page.getByText(label, { exact: true }) }).locator("strong");
    assert.equal(await metric("время").textContent(), time);
    assert.equal(await metric("токены").textContent(), tokens);
    assert.equal(await panel.locator(".task-status.inline").count(), status ? 1 : 0);
    if (status) await panel.locator(".task-status.inline").getByText(status, { exact: true }).waitFor();
  }
  await page.goto(base);
  await page.locator(".project-open").filter({ hasText: "Alpha" }).click(); await select("First");
  await run("Первая задача"); usage("First", 168);
  await testStreamSelection(page,
    delta => event("item/agentMessage/delta", "First", { itemId: "reply", delta }),
    text => event("item/completed", "First", { item: { id: "reply", type: "agentMessage", text } }));
  const plan = (id, done, extra = {}) => event("turn/plan/updated", id, {
    plan: ["Разобрать", "Исправить", "Проверить"].map((step, index) => ({
      step, status: index < done ? "completed" : index === done ? "inProgress" : "pending"
    })), ...extra
  });
  const planBox = page.locator(".agent-plan");
  plan("First", 1); await planBox.getByText("План · 1/3").click();
  await select("Second"); const editor = page.locator(".composer textarea");
  await editor.fill("Свой черновик");
  plan("First", 2);
  plan("Second", 3);
  plan("First", 3, { turnId: "obsolete" });
  await select("First");
  await planBox.getByText("План · 2/3").waitFor();
  assert(await planBox.locator("ol").isVisible(), "returning collapsed the open plan");
  assert.equal(await planBox.locator("li[data-status=completed]").count(), 2);
  await select("Second");
  assert.equal(await planBox.count(), 0, "another chat showed the active plan");
  assert.equal(await editor.inputValue(), "Свой черновик");
  await select("First");
  await planBox.getByText("План · 2/3").waitFor();
  await open();
  await panel.getByText("Codex работает", { exact: true }).waitFor();
  const timeLabel = panel.getByText("время", { exact: true });
  await timeLabel.waitFor(); await close(); await setTimer(false); await open();
  assert.equal(await timeLabel.count(), 0, "disabled timer must not mount in the live timeline");
  complete("First", 7000); await panel.getByText("Codex закончил", { exact: true }).waitFor();
  await checkBadge(panel, "completed", "Codex закончил", "check", "timeline");
  assert.equal(await timeLabel.count(), 0, "completing a task must not reveal a hidden timer");
  await close(); await setTimer(true); await open();
  await metrics("0:07", "168", "Codex закончил"); await close();
  await select("Second"); await open(); await metrics("--", "--"); await close();
  await select("First"); await open(); await metrics("0:07", "168", "Codex закончил"); await close();

  await select("Second"); await run("Вторая задача");
  assert.equal(await planBox.count(), 0, "new run inherited a plan");
  await select("First"); await open();
  // Second is running in the background. Its events update its metrics, not First's timeline.
  usage("Second", 91); event("item/agentMessage/delta", "Second", { itemId: "private-second", delta: "Только для второго" });
  complete("Second", 3000); await metrics("0:07", "168", "Codex закончил");
  await close(); assert.equal(await page.getByText("Только для второго", { exact: true }).count(), 0);
  await select("Second"); await open(); await metrics("0:03", "91", "Codex закончил"); await close();
  const expectedNotices = [
    { title: "Задача завершена", body: "Первая задача" },
    { title: "Задача завершена", body: "Вторая задача" }
  ];
  assert.deepEqual(await page.evaluate(() => window.taskNotices), expectedNotices);
  const background = page.getByText("Задача выполняется в другом чате.", { exact: false });
  for (const [status, enabled, title] of [
    ["failed", true, "Задача завершилась с ошибкой"], ["interrupted", true, "Задача остановлена"],
    ["failed", false, "Задача завершилась с ошибкой"]
  ]) {
    if (!enabled) await setOption("Уведомлять о завершении", false);
    const body = "Контроль " + (requests.length + 1);
    await run(body);
    const end = () => event("turn/completed", "Second", { turn: { status, error: status === "failed" ? { message: "Технические детали" } : undefined } });
    const icon = status === "failed" ? "circle-alert" : "circle-stop";
    if (enabled) {
      await select("First"); await background.waitFor();
      event("turn/completed", "First", { turn: { status } });
      event("turn/completed", "Second", { turnId: "obsolete", turn: { status } });
      end(); end();
      await background.waitFor({ state: "hidden" });
      await select("Second");
    } else {
      end(); end();
      await page.locator(".composer .send-button.stop").waitFor({ state: "detached" });
      await checkBadge(page.locator(".chat .task-status"), status, title, icon, "chat");
    }
    await editor.focus(); await page.keyboard.press("Control+k");
    const query = page.getByPlaceholder("Что сделать?");
    await query.fill("Ход работы"); await query.press("Enter");
    await checkBadge(panel, status, title, icon, "timeline");
    await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
    assert(await editor.evaluate(el => el === document.activeElement));
    if (enabled) expectedNotices.push({ title, body });
    assert.deepEqual(await page.evaluate(() => window.taskNotices), expectedNotices);
  }
  // Same thread id on another endpoint is not the same conversation.
  await page.locator(".project-open").filter({ hasText: "Beta" }).click(); await select("First");
  await open(); await metrics("--", "--"); await close();
  assert.deepEqual(requests.map(q => q.threadId), ["First", "Second", "Second", "Second", "Second"]);
  if (new Set(outcomeColors.values()).size !== 3) badgeIssues.push("Outcomes share one icon color: " + JSON.stringify([...outcomeColors]));
  assert.deepEqual(badgeIssues, []);
}
