import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Exercise the shipped renderer with an explicitly scheduled transport.
// No saved projects, real credentials or model turns are involved.
export async function testChat(page, url) {
  const profiles = ["Alpha", "Beta"].map(name => ({
    id: name, name, mode: "local", projectPath: "/fixture/" + name, codexBin: "codex",
    approvalPolicy: "on-request", sandboxMode: "read-only", sshTarget: ""
  }));
  const thread = id => ({ id, name: id, cwd: "/fixture", preview: id, updatedAt: 10, createdAt: 10, source: "cli", status: "idle" });
  const turns = (prefix, count) => Array.from({ length: count }, (_, i) => ({
    id: prefix + i, status: "completed", items: [
      { type: "userMessage", id: prefix + "u" + i, content: [{ type: "text", text: "Question " + prefix + i }] },
      { type: "agentMessage", id: prefix + "a" + i, text: "Answer " + prefix + i }
    ]
  }));
  const requests = [];
  const sockets = [];
  let updateChecks = 0;
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    autoCheckAppUpdates: false, autoCheckUpdates: false, animations: false, theme: "light"
  } } }));
  await page.route("**/api/app-update", route => { updateChecks++; return route.fulfill({ json: {} }); });
  await page.routeWebSocket("**/ws", socket => {
    sockets.push(socket);
    let project;
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      requests.push(q);
      if (q.type === "connect") {
        project = q.profileId;
        socket.send(JSON.stringify({ type: "connection", status: "connected", profile: profiles.find(p => p.id === project) }));
      }
      if (q.type === "listThreads") socket.send(JSON.stringify({ type: "threads", viewId: q.viewId,
        result: { data: (project === "Alpha" ? ["A", "B"] : ["C"]).map(thread) } }));
    });
  });
  const wait = async predicate => {
    for (let i = 0; i < 200; i++) { const result = predicate(); if (result) return result; await delay(25); }
    throw new Error("Missing synthetic transport event");
  };
  const take = type => wait(() => { const i = requests.findIndex(q => q.type === type); return i >= 0 && requests.splice(i, 1)[0]; });
  const emit = obj => sockets.at(-1).send(JSON.stringify(obj));
  const respond = (q, data, nextCursor = null) => emit({ type: "thread", viewId: q.viewId, result: { thread: { ...thread(q.threadId), turns: data }, nextCursor } });
  const row = id => page.locator(".thread-main").filter({ has: page.getByText(id, { exact: true }) });
  const composer = page.locator(".composer-box textarea");
  const transcript = page.locator(".messages");
  await page.goto(url);
  await page.getByRole("heading", { name: "Проект не подключён" }).waitFor();
  assert.equal(await page.locator(".welcome-mark").evaluate(el => getComputedStyle(el, "::after").animationName), "none");
  await page.getByRole("button", { name: "Подключить «Alpha»" }).click();
  await page.getByRole("button", { name: "Alpha. Подключено" }).waitFor();
  assert.equal(await page.locator("button button, [role=button] button.project-disconnect").count(), 0);
  await row("A").click(); const a = await take("readThread");
  await row("B").click(); const b = await take("readThread");
  await composer.fill("Only in B");
  respond(b, turns("b", 20), "earlier");
  await transcript.getByText("Answer b19", { exact: true }).waitFor();
  respond(a, turns("stale", 1));
  emit({ type: "error", operation: "readThread", viewId: a.viewId, message: "stale failure" });
  assert.equal(await composer.inputValue(), "Only in B");
  assert.equal(await page.locator(".chat-title h1").innerText(), "B");
  await page.getByRole("button", { name: "Предыдущие сообщения" }).click();
  const old = await take("olderTurns");
  assert.equal(old.cursor, "earlier");
  emit({ type: "olderTurns", threadId: "B", viewId: old.viewId, result: { turns: [...turns("old", 1), ...turns("b", 1)], nextCursor: null } });
  await transcript.getByText("Answer old0", { exact: true }).waitFor();
  assert.equal(await transcript.getByText("Answer b0", { exact: true }).count(), 1);
  emit({ type: "notification", message: { method: "turn/started", params: { threadId: "B", turn: { id: "step" } } } });
  emit({ type: "notification", message: { method: "turn/plan/updated", params: { threadId: "B", turnId: "step", plan: [{ step: "Check fixtures", status: "inProgress" }] } } });
  await page.getByText("План · 0/1").click();
  await page.getByText("Check fixtures").waitFor();
  const top = await transcript.evaluate(el => { el.scrollTop = 40; return el.scrollTop; });
  await page.getByRole("button", { name: "К последнему сообщению" }).waitFor();
  emit({ type: "notification", message: { method: "item/agentMessage/delta", params: { threadId: "B", turnId: "step", itemId: "live", delta: "New stream" } } });
  await transcript.getByText("New stream", { exact: true }).waitFor({ state: "attached" });
  assert.equal(await transcript.evaluate(el => el.scrollTop), top);
  await page.getByRole("button", { name: "К последнему сообщению" }).click();
  const steer = page.getByRole("button", { name: "Уточнить", exact: true });
  await steer.click(); const s = await take("steerTurn");
  assert.equal(s.expectedTurnId, "step");
  emit({ type: "error", operation: "steerTurn", viewId: s.viewId, message: "method not found" });
  await page.getByText(/Текст остался в поле ввода/).waitFor();
  assert.equal(await composer.inputValue(), "Only in B");
  await steer.click(); const retry = await take("steerTurn");
  emit({ type: "steered", viewId: retry.viewId, threadId: "B", turnId: "step" });
  await page.waitForFunction(() => document.querySelector(".composer-box textarea")?.value === "");
  await composer.fill("Draft saved in B");
  await page.locator(".project-row").filter({ hasText: "Beta" }).click();
  await row("C").waitFor();
  assert.equal(await composer.inputValue(), "");
  await page.locator(".project-row").filter({ hasText: "Alpha" }).click();
  const restored = await take("readThread");
  assert.equal(restored.threadId, "B"); respond(restored, turns("b", 1));
  await transcript.getByText("Answer b0", { exact: true }).waitFor();
  assert.equal(await composer.inputValue(), "Draft saved in B");
  await row("A").click(); const fail = await take("readThread");
  emit({ type: "error", operation: "readThread", viewId: fail.viewId, message: "offline" });
  await page.getByRole("button", { name: "Повторить загрузку" }).click(); await take("readThread");
  await sockets.at(-1).close();
  await wait(() => sockets.length === 2);
  const reconnected = await take("readThread");
  assert.equal(reconnected.threadId, "A");
  respond(reconnected, turns("reconnected", 1));
  await transcript.getByText("Answer reconnected0", { exact: true }).waitFor();
  assert.equal(updateChecks, 0, "disabled update check contacted the endpoint");
}
