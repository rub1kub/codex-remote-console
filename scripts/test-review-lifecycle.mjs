import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createRequire } from "node:module";

const { CodexBridge } = createRequire(import.meta.url)("../build/server/codexBridge.js");

export async function testReviewLifecycle(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "review-test", name: "Проверка ревью", mode: "local", projectPath: "/fixture/review" };
  const thread = { id: "review-chat", name: "Старый чат", cwd: profile.projectPath, updatedAt: 1, createdAt: 1, source: "cli", turns: [] };
  const bridge = new CodexBridge(profile), events = new EventEmitter(), frames = [], reviews = [];
  let emit, sends = 0, position = 0;
  const receive = message => bridge.handleLine(JSON.stringify(message));
  bridge.rpcStream = { writable: true, destroyed: false, write(line) {
    frames.push(JSON.parse(line)); events.emit("rpc"); return true;
  }, end() {} };
  bridge.on("notification", message => emit({ type: "notification", message }));
  async function next(method) {
    while (!frames[position]) await once(events, "rpc", { signal: AbortSignal.timeout(5000) });
    const rpc = frames[position++]; assert.equal(rpc.method, method); return rpc;
  }
  async function launch() {
    await page.getByRole("button", { name: "Команды", exact: true }).click();
    await page.getByPlaceholder("Что сделать?").fill("Review изменений");
    await page.locator(".command-item").filter({ hasText: "Review изменений" }).click();
  }
  function event(phase, id, status) {
    receive({ method: "turn/" + phase, params: { threadId: thread.id, turn: { id, status } } });
  }
  const ack = (rpc, id) => receive({ id: rpc.id, result: { turn: { id }, reviewThreadId: thread.id } });
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(async raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
      if (q.type === "sendMessage") sends++;
      try {
        if (q.type === "reviewStart") {
          reviews.push(q);
          const result = await bridge.startReview(q.target, q.threadId);
          emit({ type: "turn", clientTaskId: q.clientTaskId, result }); events.emit("ack");
        }
        if (q.type === "interrupt") await bridge.interrupt(q.threadId, q.expectedTurnId);
      } catch (error) {
        emit({ type: "error", operation: q.type, clientTaskId: q.clientTaskId, message: error.message });
      }
    });
  });
  const stop = page.locator(".composer .send-button.stop"), editor = page.locator(".composer textarea");
  try {
    await page.goto(base); await page.locator(".project-open").click(); await page.locator(".thread-main").click();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
    await editor.fill("Черновик ревью"); await launch();
    const resume = await next("thread/resume"); receive({ id: resume.id, result: { thread } });
    const first = await next("review/start"); await stop.click();
    ack(first, "early"); // Response supplies the ID before any turn/started.
    const interrupt = await next("turn/interrupt");
    assert.deepEqual(interrupt.params, { threadId: thread.id, turnId: "early" });
    receive({ id: interrupt.id, result: {} }); event("started", "early", "inProgress"); event("completed", "early", "interrupted");
    await stop.waitFor({ state: "detached" });
    await launch(); const late = await next("review/start");
    event("started", "late", "inProgress"); event("completed", "late", "completed"); await stop.waitFor({ state: "detached" });
    const delivered = once(events, "ack", { signal: AbortSignal.timeout(5000) });
    ack(late, "late"); await delivered;
    emit({ type: "error", operation: "archiveThread", threadId: "other", message: "Независимая ошибка" });
    const other = page.getByRole("alert").filter({ hasText: "Независимая ошибка" }); await other.waitFor();
    assert.equal(await stop.count(), 0); assert.equal(bridge.liveTurn, undefined);
    await launch(); const fail = await next("review/start"); receive({ id: fail.id, error: { code: -1, message: "Отказ ревью" } });
    const failure = page.getByRole("alert").filter({ hasText: "Отказ ревью" }); await failure.waitFor();
    assert(await other.isVisible()); await stop.waitFor({ state: "detached" });
    await launch(); const retry = await next("review/start");
    assert.equal(await failure.count(), 0); assert(await other.isVisible());
    await stop.click(); event("started", "retry", "inProgress"); // Notification supplies ID before the response.
    const secondInterrupt = await next("turn/interrupt"); assert.equal(secondInterrupt.params.turnId, "retry");
    receive({ id: secondInterrupt.id, result: {} }); ack(retry, "retry"); event("completed", "retry", "interrupted");
    await stop.waitFor({ state: "detached" }); assert.equal(await editor.inputValue(), "Черновик ревью");
    assert.equal(sends, 0); assert.equal(frames.filter(f => f.method === "turn/interrupt").length, 2);
    assert.equal(reviews.length, 4); assert.equal(new Set(reviews.map(q => q.clientTaskId)).size, 4);
  } finally { bridge.dispose(); }
}
