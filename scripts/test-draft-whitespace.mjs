import assert from "node:assert/strict";

export async function testDraftWhitespace(page, base) {
  page.setDefaultTimeout(4000);
  const project = { id: "ws-text", name: "Текст", projectPath: "/fixture/text", mode: "local" };
  const code = "    subtotal = 2\n    total = subtotal + 3\n", queued = "\tfirst()\n\tsecond()  \n";
  const turn = { id: "history", status: "completed", items: [
    { type: "userMessage", id: "previous", content: [{ type: "text", text: code }] }
  ] };
  const thread = { id: "A", name: "История", preview: "", cwd: project.projectPath, updatedAt: 1, createdAt: 1, source: "cli", turns: [turn] };
  const sends = []; let emit;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [project] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => {
    emit = obj => socket.send(JSON.stringify(obj));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile: project });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
      if (q.type === "sendMessage") {
        sends.push(q);
        const run = { id: "run-" + sends.length };
        emit({ type: "turn", clientTaskId: q.clientTaskId, result: { turn: run } });
        emit({ type: "notification", message: { method: "turn/started", params: { threadId: thread.id, turn: run } } });
      }
    });
  });
  const done = n => emit({ type: "notification", message: { method: "turn/completed",
    params: { threadId: thread.id, turn: { id: "run-" + n, status: "completed" } } } });
  await page.goto(base); await page.locator(".project-open").click(); await page.locator(".thread-main").click();
  const users = page.locator(".message.user .message-content");
  await users.first().waitFor();
  const editor = page.locator(".composer textarea"), send = page.locator(".composer .send-button");
  await editor.fill("  \n\t"); assert(await send.isDisabled()); await editor.press("Enter");
  assert.equal(sends.length, 0);
  await editor.fill(code); await send.click();
  await page.locator(".task-status-main").filter({ hasText: "Начинаю задачу" }).waitFor();
  assert.equal(sends[0].text, code); assert.equal(sends[0].input[0].text, code);
  assert.equal(await users.first().textContent(), code, "restored message changed");
  assert.equal(await users.last().textContent(), code, "optimistic message changed");
  await editor.fill(queued); await page.locator(".send-button.queue").click();
  assert.equal(sends.length, 1); done(1);
  await users.filter({ hasText: "second()" }).waitFor();
  await page.locator(".task-status-main").filter({ hasText: "Начинаю задачу" }).waitFor();
  assert.equal(sends.length, 2); assert.equal(sends[1].text, queued); assert.equal(sends[1].input[0].text, queued);
  assert.equal(await users.last().textContent(), queued); done(2);
}
