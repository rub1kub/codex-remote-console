import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createRequire } from "node:module";

const { CodexBridge } = createRequire(import.meta.url)("../build/server/codexBridge.js");

export async function testTurnSteering(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "steer-qa", name: "Уточнение QA", mode: "local", projectPath: "/fixture/steer" };
  const [a, b] = ["Первый", "Второй"], thread = id => ({ id, name: id, preview: id, cwd: profile.projectPath,
    updatedAt: 12, createdAt: 10, source: "cli", status: "idle", turns: [] });
  const bridge = new CodexBridge(profile), events = new EventEmitter(), frames = [], steers = [], sends = [];
  bridge.rpcStream = { writable: true, destroyed: false, write(line) { frames.push(JSON.parse(line)); events.emit("rpc"); return true; }, end() {} };
  const receive = v => bridge.handleLine(JSON.stringify(v));
  const turnEvent = (method, turn, threadId = a) => receive({ method, params: { threadId, turn: { id: turn, status: method === "turn/completed" ? "completed" : "inProgress" } } });
  let emit, i = 0;
  bridge.on("notification", message => emit({ type: "notification", message }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(async raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [a, b].map(thread) } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      if (q.type === "sendMessage") {
        sends.push(q); const id = "turn-" + sends.length;
        emit({ type: "turn", clientTaskId: q.clientTaskId, result: { turn: { id } } });
        turnEvent("turn/started", id, q.threadId);
      }
      if (q.type === "steerTurn") {
        steers.push(q);
        try { await bridge.steerTurn(q.threadId, q.expectedTurnId, q.text);
          emit({ type: "steered", viewId: q.viewId, threadId: q.threadId, turnId: q.expectedTurnId });
        } catch (e) { emit({ type: "error", operation: "steerTurn", viewId: q.viewId, message: e.message }); }
      }
    });
  });
  const editor = page.locator(".composer textarea"), notice = page.locator(".steer-notice");
  const steer = page.getByRole("button", { name: "Уточнить", exact: true });
  const select = async id => { await page.locator(".thread-main").filter({ hasText: id }).click();
    await page.locator(".chat-title h1").getByText(id, { exact: true }).waitFor();
    await page.locator(".thread-loading").waitFor({ state: "detached" }); };
  async function sendSteer(text, turn) {
    await editor.fill(text); await steer.click();
    while (!frames[i]) await once(events, "rpc", { signal: AbortSignal.timeout(5000) });
    const rpc = frames[i++]; assert.equal(rpc.method, "turn/steer"); assert.equal(rpc.params.threadId, a);
    assert.equal(rpc.params.expectedTurnId, turn); assert.equal(rpc.params.input[0].text, text); return rpc.id;
  }
  try {
    await page.goto(base); await page.locator(".project-open").click(); await select(b);
    await editor.fill("Черновик Б"); await select(a); await editor.fill("Первая задача"); await editor.press("Enter");
    const first = await sendSteer("Уточнение А", "turn-1"); await select(b);
    receive({ id: first, result: {} }); await select(a);
    await notice.getByText("Уточнение передано агенту.").waitFor(); assert.equal(await editor.inputValue(), "");
    const refused = await sendSteer("Другое уточнение", "turn-1"); await select(b);
    receive({ id: refused, error: { code: -32000, message: "Тестовый отказ" } });
    assert.equal(await notice.count(), 0); assert.equal(await editor.inputValue(), "Черновик Б");
    await select(a); await notice.getByText(/Тестовый отказ/).waitFor(); assert.equal(await editor.inputValue(), "Другое уточнение");
    const old = await sendSteer("Ещё одно уточнение", "turn-1");
    turnEvent("turn/completed", "другой ход", b);
    assert(await page.getByRole("button", { name: "Передаю…" }).isDisabled());
    turnEvent("turn/completed", "turn-1");
    await notice.getByText(/можно отправить новое сообщение/).waitFor();
    await editor.fill("Вторая задача"); assert(await page.locator(".composer .send-button").isEnabled());
    await editor.press("Enter"); const current = await sendSteer("Тот же текст", "turn-2");
    receive({ id: old, result: {} });
    emit({ type: "error", operation: "steerTurn", viewId: steers[2].viewId, message: "Старый отказ" });
    await notice.getByText("Передаю уточнение…").waitFor(); assert.equal(await editor.inputValue(), "Тот же текст");
    await editor.fill("Другие слова"); await editor.fill("Тот же текст");
    receive({ id: current, result: {} }); await notice.getByText("Уточнение передано агенту.").waitFor();
    assert.equal(await editor.inputValue(), "Тот же текст"); assert.equal(await page.getByText(/Старый отказ/).count(), 0);
    turnEvent("turn/completed", "turn-2"); await select(b); assert.equal(await editor.inputValue(), "Черновик Б");
    assert.equal(steers.length, 4); assert.equal(new Set(steers.map(q => q.viewId)).size, 4);
    assert.deepEqual(sends.map(q => [q.threadId, q.text]), [[a, "Первая задача"], [a, "Вторая задача"]]);
  } finally { bridge.dispose(); }
}
