import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { checkControl } from "./test-control-states.mjs";
import { testQueueRecovery } from "./test-queue-recovery.mjs";
import { testProjectCommandPanel, testProjectInspectionPanels } from "./test-project-panels.mjs";

// Exercise the shipped renderer with an explicitly scheduled transport.
// No saved projects, real credentials or model turns are involved.
export async function testChat(page, url, capture, { stopAfterFollow = false } = {}) {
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
    autoCheckAppUpdates: false, autoCheckUpdates: false, animations: false, theme: "dark"
  } } }));
  await page.route("**/api/app-update*", route => { updateChecks++; return route.fulfill({ json: {} }); });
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
  const transcript = page.getByRole("region", { name: "История чата" });
  await page.goto(url);
  await page.getByRole("heading", { name: "Проект не подключён" }).waitFor();
  assert.equal(await page.locator(".welcome-mark").evaluate(el => getComputedStyle(el, "::after").animationName), "none");
  const emptyWidth = await transcript.evaluate(el => el.clientWidth);
  await page.getByRole("button", { name: "Подключить «Alpha»" }).click();
  await page.getByRole("button", { name: "Alpha. Подключено" }).waitFor();
  assert.equal(await page.locator("button button, [role=button] button.project-disconnect").count(), 0);
  const firstRow = page.locator(".thread-row").filter({ has: row("A") });
  const firstX = (await firstRow.boundingBox()).x;
  await row("A").hover();
  assert.equal((await firstRow.boundingBox()).x, firstX, "hover moves the chat row");
  await page.mouse.move(1, 1);
  await row("A").focus(); await page.keyboard.press("Tab");
  assert(await firstRow.locator(".thread-action").evaluate(el => el.matches(":focus-visible")));
  assert.equal(await firstRow.locator(".thread-actions").evaluate(el => getComputedStyle(el).opacity), "1");
  await row("A").click(); const a = await take("readThread");
  await firstRow.locator(".thread-loading").waitFor();
  assert.equal(await firstRow.locator(".thread-actions").evaluate(el => getComputedStyle(el).opacity), "1");
  await row("B").click(); const b = await take("readThread");
  await composer.fill("Only in B");
  respond(b, turns("b", 20), "earlier");
  await transcript.getByText("Answer b19", { exact: true }).waitFor();
  respond(a, turns("stale", 1));
  emit({ type: "error", operation: "readThread", viewId: a.viewId, message: "stale failure" });
  assert.equal(await composer.inputValue(), "Only in B");
  assert.equal(await page.locator(".chat-title h1").innerText(), "B");
  const tail = () => transcript.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  assert.equal(await transcript.evaluate(el => el.clientWidth), emptyWidth, "scrollbar changed text width");
  assert(await tail() <= 1, "opened history is not at its end");
  await transcript.hover(); await page.mouse.wheel(0, -100);
  await page.waitForFunction(() => { const el = document.querySelector(".messages"); return el.scrollHeight - el.clientHeight - el.scrollTop > 56; });
  const thumb = await transcript.evaluate(el => {
    const r = el.getBoundingClientRect(), h = el.clientHeight;
    return { x: r.right - (r.width - el.clientWidth || 8) / 2,
      y: r.top + h * (el.scrollTop + h / 2) / el.scrollHeight, top: el.scrollTop };
  });
  await page.mouse.move(thumb.x, thumb.y); await page.mouse.down();
  try { await page.mouse.move(thumb.x, thumb.y - 70, { steps: 5 }); }
  finally { await page.mouse.up(); }
  assert((await transcript.evaluate(el => el.scrollTop)) < thumb.top - 120, "native thumb drag did not scroll the chat");
  await transcript.focus();
  const afterDrag = await transcript.evaluate(el => el.scrollTop);
  await page.keyboard.press("PageUp");
  await page.waitForFunction(top => document.querySelector(".messages").scrollTop < top, afterDrag);
  await transcript.blur();
  await transcript.hover(); await page.mouse.wheel(0, -600);
  if (capture) await capture(transcript, "conversation-scroll-dark");
  await page.getByRole("button", { name: "Предыдущие сообщения" }).click();
  const firstPageRequest = await take("olderTurns");
  const pageFailure = message => emit({ type: "error", operation: "olderTurns", viewId: firstPageRequest.viewId, message });
  const banner = text => page.getByRole("alert").filter({ hasText: text });
  const general = "Тестовое уведомление проекта", paging = "Не удалось получить предыдущую страницу";
  emit({ type: "error", message: general });
  pageFailure(paging);
  await banner(general).waitFor(); await banner(paging).waitFor();
  await page.getByRole("button", { name: "Предыдущие сообщения" }).click();
  const old = await take("olderTurns");
  assert.equal(old.cursor, "earlier");
  assert.equal(old.cursor, firstPageRequest.cursor);
  const preserved = transcript.getByText("Question b0", { exact: true });
  const beforePrepend = (await preserved.boundingBox()).y;
  emit({ type: "notification", message: { method: "turn/started", params: { threadId: "B", turn: { id: "step" } } } });
  emit({ type: "olderTurns", threadId: "B", viewId: old.viewId, result: { turns: [...turns("old", 1), ...turns("b", 1)], nextCursor: null } });
  emit({ type: "notification", message: { method: "item/agentMessage/delta", params: {
    threadId: "B", turnId: "step", itemId: "while-paging", delta: "Streaming during pagination. ".repeat(55) + "Page received."
  } } });
  await transcript.getByText("Answer old0", { exact: true }).waitFor();
  await transcript.getByText(/Page received\.$/).last().waitFor({ state: "attached" });
  assert(Math.abs((await preserved.boundingBox()).y - beforePrepend) <= 1, "loading older turns moved the reading position");
  assert.equal(await transcript.getByText("Answer b0", { exact: true }).count(), 1);
  assert.equal(await banner(paging).count(), 0, "successful page retry left a stale error");
  assert(await banner(general).isVisible(), "history success dismissed an unrelated warning");
  await page.locator(".error-banner").filter({ hasText: general }).getByRole("button", { name: "Закрыть" }).click();
  emit({ type: "notification", message: { method: "turn/plan/updated", params: { threadId: "B", turnId: "step", plan: [{ step: "Check fixtures", status: "inProgress" }] } } });
  await page.getByText("План · 0/1").click();
  await page.getByText("Check fixtures").waitFor();
  const top = await transcript.evaluate(el => { el.scrollTop = 40; return el.scrollTop; });
  const latest = page.getByRole("button", { name: "К последнему сообщению" });
  await latest.waitFor();
  emit({ type: "notification", message: { method: "item/agentMessage/delta", params: { threadId: "B", turnId: "step", itemId: "live", delta: "New stream" } } });
  await transcript.getByText("New stream", { exact: true }).waitFor({ state: "attached" });
  assert.equal(await transcript.evaluate(el => el.scrollTop), top);
  await latest.press("Enter");
  await latest.waitFor({ state: "detached" });
  const focusInHistory = () => transcript.evaluate(el => document.activeElement === el);
  assert(await focusInHistory(), "jumping to the latest message lost keyboard focus");
  assert(await tail() <= 1, "the latest message is not at the bottom after the jump");
  for (const end of ["Tail one", "Tail two"]) {
    emit({ type: "notification", message: { method: "item/agentMessage/delta", params: {
      threadId: "B", turnId: "step", itemId: "live", delta: "\n\n" + "Longer reply. ".repeat(55) + end
    } } });
    await transcript.getByText(new RegExp(end + "$")).last().waitFor({ state: "attached" });
    assert(await tail() <= 1, "following output lost the bottom after a streaming update");
  }
  assert(await focusInHistory(), "streaming again moved keyboard focus out of the transcript");
  assert.equal(await composer.inputValue(), "Only in B");
  await page.keyboard.press("PageUp");
  await latest.waitFor();
  await page.keyboard.press("End");
  await latest.waitFor({ state: "detached" });
  if (stopAfterFollow) return;
  const steer = page.getByRole("button", { name: "Уточнить", exact: true });
  await checkControl(page, page.locator(".send-button.queue"), "queue", 3);
  await checkControl(page, page.locator(".send-button.stop"), "stop", 3);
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
  emit({ type: "error", operation: "readThread", viewId: fail.viewId, message: "thread not found" });
  const missing = banner("Codex app-server не вернул этот чат");
  await missing.waitFor();
  await page.locator(".error-banner").filter({ has: missing }).getByRole("button", { name: "Обновить" }).waitFor();
  const fresh = turns("fresh", 1);
  const columns = Array.from({ length: 18 }, (_, i) => "Поле " + (i + 1));
  fresh[0].items[1].text += "\n\n" + [columns, columns.map(() => "---"), columns.map((_, i) => "v" + i)]
    .map(cells => "| " + cells.join(" | ") + " |").join("\n");
  const snippet = "\n    first()  \n\n\tsecond()\n  ";
  fresh[0].items[1].text += "\n\n```text\n" + snippet + "\n```";
  await row("B").click(); respond(await take("readThread"), fresh);
  await transcript.getByText("Answer fresh0", { exact: true }).waitFor();
  const tableRegion = transcript.getByRole("group", { name: "Таблица сообщения" });
  assert.equal(await tableRegion.getByRole("columnheader").count(), columns.length);
  assert.equal(await tableRegion.getByRole("cell").last().innerText(), "v17");
  await tableRegion.focus(); await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".message-table-scroll").scrollLeft > 0);
  assert(await tableRegion.evaluate(el => el.scrollWidth > el.clientWidth &&
    document.documentElement.scrollWidth <= window.innerWidth && el.getBoundingClientRect().right <= window.innerWidth),
    "wide table expanded the chat instead of scrolling inside the message");
  let copied = "предыдущий текст", rejectCopy = true;
  await page.exposeFunction("writeFixtureClipboard", text => {
    if (rejectCopy) throw new Error("Synthetic clipboard unavailable");
    copied = text;
  });
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: text => window.writeFixtureClipboard(text) }
  }));
  const block = transcript.locator(".code-block");
  assert.equal(await block.locator("pre").textContent(), snippet, "code display trimmed a significant space");
  const draftBeforeCopy = await composer.inputValue();
  await block.getByRole("button", { name: "Копировать" }).click();
  await block.getByRole("button", { name: "Не удалось скопировать" }).waitFor();
  assert.equal(copied, "предыдущий текст");
  assert.equal(await composer.inputValue(), draftBeforeCopy);
  rejectCopy = false;
  await block.getByRole("button", { name: "Не удалось скопировать" }).click();
  await block.getByRole("button", { name: "Скопировано" }).waitFor();
  assert.equal(copied, snippet, "copying the snippet lost indentation or blank lines");
  await transcript.getByRole("button", { name: "Скопировать ответ" }).click();
  await transcript.locator(".reply-copy[aria-label='Скопировано']").waitFor();
  assert.equal(copied, fresh[0].items[1].text, "copying the whole reply changed its Markdown");
  assert.equal(await missing.count(), 0, "history warning leaked to another chat");
  pageFailure("Устаревшая ошибка страницы");
  await row("A").click(); const reopen = await take("readThread");
  emit({ type: "error", operation: "readThread", viewId: reopen.viewId, message: "offline" });
  await page.getByRole("button", { name: "Повторить загрузку" }).click(); await take("readThread");
  assert.equal(await banner("Устаревшая ошибка страницы").count(), 0);
  await sockets.at(-1).close();
  await wait(() => sockets.length === 2);
  const reconnected = await take("readThread");
  assert.equal(reconnected.threadId, "A");
  respond(reconnected, turns("reconnected", 1));
  await transcript.getByText("Answer reconnected0", { exact: true }).waitFor();
  // Hold a small local read in A: B must remain usable without borrowing A's files.
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      if (this.name === "slow-A.txt") {
        await new Promise(resolve => { window.releaseFixtureFile = resolve; });
        File.prototype.text = read;
      }
      return read.call(this);
    };
  });
  const chooser = page.locator('.composer-box input[type="file"]');
  const attach = name => chooser.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("sample") });
  const chip = name => page.getByRole("button", { name: "Убрать вложение: " + name, exact: true });
  await composer.fill("Draft A while reading");
  await attach("slow-A.txt");
  await page.waitForFunction(() => typeof window.releaseFixtureFile === "function");
  await composer.press("Enter");
  assert(!requests.some(r => r.type === "sendMessage"), "sent a draft while its file was pending");
  await row("B").click(); respond(await take("readThread"), turns("independent", 1));
  await transcript.getByText("Answer independent0", { exact: true }).waitFor();
  await attach("fast-B.txt"); await chip("fast-B.txt").waitFor();
  await page.evaluate(() => window.releaseFixtureFile());
  assert.equal(await chip("slow-A.txt").count(), 0, "another chat received the unfinished file");
  await chip("fast-B.txt").click();
  await row("A").click(); respond(await take("readThread"), turns("reconnected", 1));
  await chip("slow-A.txt").waitFor();
  assert.equal(await chip("fast-B.txt").count(), 0);
  assert.equal(await composer.inputValue(), "Draft A while reading");
  await chip("slow-A.txt").click();
  await composer.focus();
  const approval = page.getByRole("dialog", { name: "Запрос подтверждения" });
  for (const id of [41, 42]) emit({ type: "notification", message: { id, method: "item/commandExecution/requestApproval", params: { command: "fixture-" + id } } });
  await approval.getByText(/ещё 1/).waitFor();
  await page.keyboard.press("Escape"); await page.keyboard.press("Tab");
  const decline = approval.getByRole("button", { name: "Отклонить запрос", exact: true });
  assert(await decline.evaluate(el => el === document.activeElement));
  assert(!requests.some(r => r.type === "respondRequest"));
  await decline.press("Enter");
  const declined = await take("respondRequest");
  assert.equal(declined.requestId, 41); assert.equal(declined.result.decision, "decline");
  await approval.getByText("fixture-42").waitFor();
  await approval.getByRole("button", { name: "Разрешить", exact: true }).press("Enter");
  const approved = await take("respondRequest");
  assert.equal(approved.requestId, 42); assert.equal(approved.result.decision, "accept");
  await approval.waitFor({ state: "detached" });
  assert(await composer.evaluate(el => el === document.activeElement));
  // A failed historical attach occurs BEFORE turn/start. Never show the
  // optimistic message as delivered, lose attachments or overwrite new work.
  await page.route("**/api/project/checkpoint", route => route.fulfill({ json: { error: "Fixture workspace" } }));
  const submit = page.locator(".composer-box .send-button:not(.queue):not(.stop)");
  await composer.fill("Resume fixture");
  await page.locator('.composer-box input[type="file"]').setInputFiles({
    name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("fixture")
  });
  await page.locator(".attachment-chip").getByText("note.txt").waitFor();
  await submit.click();
  const first = await take("sendMessage");
  assert(first.clientTaskId && first.threadId === "A");
  await composer.fill("New draft");
  const rejectResume = req => emit({ type: "error", operation: "sendMessage", clientTaskId: req.clientTaskId,
    notSent: true, message: "thread/resume timed out after 180000ms." });
  rejectResume(first);
  await page.getByText(/Сообщение не отправлено и возвращено в черновик/).first().waitFor();
  assert.equal(await composer.inputValue(), "Resume fixture\n\nNew draft");
  assert.equal(await transcript.getByText(/Resume fixture/).count(), 0);
  await page.locator(".attachment-chip").getByText("note.txt").waitFor();
  // A late error after navigation belongs to the original chat.
  await submit.click();
  const second = await take("sendMessage");
  await row("B").click(); respond(await take("readThread"), turns("other", 1));
  await transcript.getByText("Answer other0", { exact: true }).waitFor();
  await composer.fill("Other chat");
  rejectResume(second);
  await submit.waitFor();
  assert.equal(await composer.inputValue(), "Other chat");
  assert.equal(await page.locator(".attachment-chip").count(), 0);
  await row("A").click(); respond(await take("readThread"), turns("returned", 1));
  await transcript.getByText("Answer returned0", { exact: true }).waitFor();
  await page.locator(".attachment-chip").getByText("note.txt").waitFor();
  assert.equal(await composer.inputValue(), "Resume fixture\n\nNew draft");
  assert(!requests.some(q => q.type === "sendMessage"), "resume failure triggered an automatic resend");
  await testQueueRecovery({ page, composer, take, emit, row, respond, turns, requests });
  await testProjectCommandPanel(page);
  await testProjectInspectionPanels(page, { take, emit, requests });
  assert.equal(updateChecks, 0, "disabled update check contacted the endpoint");
}
