import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function testInterruptRecovery(page, base, dataDir, capture) {
  if (process.platform === "win32") return; // Local fixture uses a POSIX shebang.
  page.setDefaultTimeout(4500);
  const projectPath = await mkdtemp(path.join(dataDir, "interrupt-recovery-"));
  const codexBin = path.join(projectPath, "fixture-cli");
  await writeFile(codexBin, `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) { console.log("codex-cli 0.145.0"); return; }
const thread = { id: "qa-thread", name: "Отказ остановки QA", cwd: process.cwd(), source: "cli", createdAt: 1, updatedAt: 1, turns: [] };
let turns = 0;
const emit = message => console.log(JSON.stringify(message));
fs.watch(".", { persistent: false }, (_event, file) => {
  if (file !== "qa-event.json" || !fs.existsSync(file)) return;
  const message = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.unlinkSync(file);
  emit(message);
});
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (id == null) return;
  if (method === "turn/start" || method === "turn/interrupt") fs.appendFileSync("qa-rpc.jsonl", line + "\\n");
  if (method === "turn/interrupt") return; // The test releases each reply independently.
  if (method === "turn/start") {
    const turnId = "qa-turn-" + ++turns, threadId = params.threadId;
    emit({ id, result: { turn: { id: turnId } } });
    emit({ method: "turn/started", params: { threadId, turn: { id: turnId, status: "inProgress" } } });
    emit({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "answer-" + turnId, delta: "Пишу «" + turnId + "»" } });
    return;
  }
  const result = method === "thread/list" ? { data: [thread] } :
    ["thread/resume", "thread/start", "thread/read"].includes(method) ? { thread } : method.endsWith("/list") ? { data: [] } : {};
  emit({ id, result });
});
`, { mode: 0o755 });
  const { profile } = await (await page.request.post(base + "/api/profiles", { data: {
    mode: "local", name: "Очередь QA", projectPath, codexBin,
  } })).json();
  assert(profile);
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, theme: "dark", autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false,
  } } }));
  await page.route("**/api/project/checkpoint", route => route.fulfill({ json: {} }));
  const frames = [];
  page.on("websocket", ws => ws.on("framereceived", ({ payload }) => frames.push(JSON.parse(payload.toString()))));

  const calls = async method => (await readFile(path.join(projectPath, "qa-rpc.jsonl"), "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return "";
  })).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(call => call.method === method);
  async function waitFor(read, description) {
    for (let i = 0; i < 80; i++) {
      const result = await read();
      if (result) return result;
      await delay(25);
    }
    throw new Error(description);
  }
  const attempt = index => waitFor(async () => (await calls("turn/interrupt"))[index - 1], `No interrupt attempt ${index}`);
  async function emit(message) {
    const next = path.join(projectPath, "qa-event.next");
    await writeFile(next, JSON.stringify(message));
    await rename(next, path.join(projectPath, "qa-event.json"));
  }
  const delta = (turnId, text) => emit({ method: "item/agentMessage/delta", params: {
    threadId: "qa-thread", turnId, itemId: "answer-" + turnId, delta: text,
  } });
  const complete = (turnId, status) => emit({ method: "turn/completed", params: { threadId: "qa-thread", turn: { id: turnId, status } } });
  const fail = (id, message) => emit({ id, error: { code: -32000, message } });
  const editor = page.locator(".composer textarea"), taskStatus = page.locator(".task-status-main");
  const stopping = taskStatus.getByText("Останавливаю задачу", { exact: true });
  const send = page.locator(".composer .send-button:not(.queue):not(.stop)"), queue = page.locator(".composer .send-button.queue");
  const interrupt = page.getByRole("button", { name: "Прервать и отправить", exact: true });
  const returnDraft = page.getByRole("button", { name: "Вернуть в черновик", exact: true });
  const stop = page.locator(".composer .send-button.stop");
  const firstText = "Первая задача", secondText = "Следующий текст остаётся в очереди";
  await page.goto(base);
  // Use keyboard for the connection; the click under test is the queue action.
  await page.getByRole("button", { name: `${profile.name}. Не подключено`, exact: true }).press("Enter");
  await page.locator(".thread-main").filter({ hasText: "Отказ остановки QA" }).press("Enter");
  await page.getByRole("heading", { name: "Отказ остановки QA", exact: true }).waitFor();
  await editor.fill(firstText); await send.click();
  await page.getByText("Пишу «qa-turn-1»", { exact: true }).waitFor();
  await editor.fill(secondText); await queue.click(); await interrupt.waitFor();
  await interrupt.click(); await stopping.waitFor();
  const first = await attempt(1);
  assert.deepEqual(first.params, { threadId: "qa-thread", turnId: "qa-turn-1" });
  const refusal = "QA: остановка не удалась";
  await fail(first.id, refusal);
  await page.getByRole("alert").filter({ hasText: refusal }).waitFor();
  if (await stopping.count()) await capture?.(page, "s253-interrupt-refused-before");
  assert.equal(await stopping.count(), 0, "refused interrupt is still shown as in progress");
  await taskStatus.getByText("Пишу ответ", { exact: true }).waitFor();
  await page.getByText("В очереди 1", { exact: true }).waitFor();
  assert.equal((await calls("turn/start")).length, 1);
  await capture?.(page, "s253-interrupt-refused-fixed");
  await returnDraft.press("Enter");
  assert.equal(await editor.inputValue(), secondText);
  assert(await editor.evaluate(el => el === document.activeElement));
  assert.equal((await calls("turn/start")).length, 1);

  // Retry on A, then let A finish naturally before the interrupt response.
  await queue.click(); await interrupt.click(); await stopping.waitFor();
  const delayed = await attempt(2);
  assert.deepEqual(delayed.params, first.params);
  assert.equal(await page.getByRole("alert").filter({ hasText: refusal }).count(), 0);
  await interrupt.press("Enter");
  await delta("qa-turn-1", " · поздняя порция");
  await page.getByText("Пишу «qa-turn-1» · поздняя порция", { exact: true }).waitFor();
  assert(await stopping.isVisible());
  assert.equal((await calls("turn/interrupt")).length, 2);
  await complete("qa-turn-1", "completed");
  await page.getByText("Пишу «qa-turn-2»", { exact: true }).waitFor();
  assert.equal((await calls("turn/start")).length, 2);
  assert.equal(await stopping.count(), 0);

  await stop.click(); await stopping.waitFor();
  const current = await attempt(3);
  assert.deepEqual(current.params, { threadId: "qa-thread", turnId: "qa-turn-2" });
  await fail(delayed.id, "QA: запоздалый отказ предыдущего хода");
  const stale = await waitFor(() => frames.find(frame => frame.operation === "interrupt" && frame.message?.includes("запоздалый")), "No stale WebSocket reply");
  assert(Number.isInteger(stale.viewId), "The backend must echo the stop attempt correlation");
  await delta("qa-turn-2", " · активен");
  await page.getByText("Пишу «qa-turn-2» · активен", { exact: true }).waitFor();
  assert(await stopping.isVisible());
  assert.equal(await page.getByRole("alert").filter({ hasText: /запоздалый/ }).count(), 0);
  await emit({ id: current.id, result: {} });
  const ack = await waitFor(() => frames.find(frame => frame.type === "interrupt"), "No WebSocket interrupt acknowledgement");
  assert(Number.isInteger(ack.viewId) && ack.viewId !== stale.viewId);
  assert(await stopping.isVisible(), "Interrupt acknowledgement is not a terminal event");
  await complete("qa-turn-2", "interrupted");
  await stop.waitFor({ state: "detached" });
  assert.equal(await stopping.count(), 0);
  assert.equal((await calls("turn/start")).length, 2);
  assert.equal((await calls("turn/interrupt")).length, 3);
}
