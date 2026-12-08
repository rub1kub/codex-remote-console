import assert from "node:assert/strict";

export async function testChatTailLayout(page, base, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 492, height: 354 }); // 860×620 at 175%.
  const profile = { id: "chat-tail-layout", name: "История QA", mode: "local", projectPath: "/fixture/chat-tail" };
  const thread = { id: "tail", name: "Последнее сообщение", cwd: profile.projectPath, createdAt: 1, updatedAt: 1, source: "cli",
    turns: Array.from({ length: 12 }, (_, i) => ({ id: `previous-${i}`, status: "completed", items: [
      { type: "userMessage", id: `question-${i}`, content: [{ type: "text", text: `Вопрос ${i}` }] },
      { type: "agentMessage", id: `answer-${i}`, text: `Текст ответа ${i}` },
    ] })) };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "dark", animations: false, enterToSend: true, showTaskTimer: true, notifyOnCompletion: false,
    autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  const requests = [], turn = { id: "tail-live" };
  let emit;
  const event = (method, extra) => emit({ type: "notification", message: { method, params: {
    threadId: thread.id, turnId: turn.id, ...extra,
  } } });
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
      if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
      if (request.type === "sendMessage") {
        requests.push(request.text);
        emit({ type: "turn", clientTaskId: request.clientTaskId, result: { turn } });
        event("turn/started", { turn });
      }
    });
  });

  await page.goto(base);
  await page.locator(".project-open").click(); await page.locator(".thread-main").click();
  const history = page.getByRole("region", { name: "История чата" });
  await history.getByText("Текст ответа 11", { exact: true }).waitFor();
  const editor = page.locator(".composer textarea"), request = "Синтетический запрос";
  await editor.fill(request); await editor.press("Enter");
  const active = page.locator(".task-status.working"), done = page.locator(".task-status.done");
  await active.waitFor();
  const replyId = "fixture-reply", first = "Синтетический ответ начался.", last = "Ответ окончен.";
  event("item/agentMessage/delta", { itemId: replyId, delta: first });
  await history.getByText(first, { exact: true }).waitFor();

  const draft = ["Один", "Два", "Три", "Четыре", "Пять"].join("\n");
  await editor.fill(draft); await editor.press("ArrowLeft");
  const caret = await editor.evaluate(el => el.selectionStart);
  const jump = page.getByRole("button", { name: "К последнему сообщению" });
  const readAbove = async () => {
    await history.press("Home");
    await page.waitForFunction(() => document.querySelector(".messages").scrollTop <= 1);
    await jump.waitFor();
  };
  await readAbove();
  const answer = `${first}\n\n${last}`;
  event("item/agentMessage/delta", { itemId: replyId, delta: `\n\n${last}` });
  event("item/completed", { item: { id: replyId, type: "agentMessage", text: answer } });
  event("turn/completed", { turn: { ...turn, status: "completed", durationMs: 4000 } });
  await done.getByText("Codex закончил", { exact: true }).waitFor();

  const lastLine = history.getByText(last, { exact: true });
  const lastCopy = history.getByRole("button", { name: "Скопировать ответ", exact: true }).last();
  const geometry = () => lastLine.evaluate(el => {
    const scroll = el.closest(".messages"), scrollBox = scroll.getBoundingClientRect();
    const copy = el.closest(".message").querySelector(".reply-copy");
    const rect = document.createRange();
    rect.selectNodeContents(el);
    const lineRects = [...rect.getClientRects()];
    const scrollTop = scrollBox.top + scroll.clientTop, scrollBottom = scrollTop + scroll.clientHeight;
    const inView = box => box.top >= scrollTop - 1 && box.bottom <= scrollBottom + 1;
    const number = value => Math.round(value * 10) / 10;
    return { full: lineRects.length > 0 && lineRects.every(inView), copy: inView(copy.getBoundingClientRect()),
      height: scroll.clientHeight, lastTop: number(lineRects[0].top - scrollTop),
      paddingBottom: getComputedStyle(scroll).paddingBottom,
      turnMarginBottom: getComputedStyle(el.closest(".turn-group")).marginBottom,
      tail: number(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop) };
  });
  for (const [zoom, width, height] of [[175, 492, 354], [200, 430, 310]]) {
    if (zoom === 200) {
      await page.setViewportSize({ width, height });
      await readAbove();
    }
    await jump.press("Enter"); await jump.waitFor({ state: "detached" });
    const afterJump = await geometry();
    await capture?.(page.locator(".app-shell"), afterJump.full && afterJump.copy
      ? `s234-chat-tail-${zoom}-fixed` : `s234-chat-tail-${zoom}-before`);
    assert(await done.isVisible(), "the completion badge disappeared before the layout was checked");
    assert(afterJump.full && afterJump.copy && Math.abs(afterJump.tail) <= 1,
      `The last line and its action must fit at the bottom at ${zoom}%: ${JSON.stringify(afterJump)}`);

    // From the editor, keyboard navigation reaches the final reply action without losing the line.
    await editor.focus(); await page.keyboard.press("Shift+Tab");
    const focused = await lastCopy.evaluate(el => ({ ok: el === document.activeElement && el.matches(":focus-visible"),
      label: document.activeElement?.getAttribute("aria-label"), className: document.activeElement?.className }));
    assert(focused.ok, `Shift+Tab did not reach the last copy action at ${zoom}%: ${JSON.stringify(focused)}`);
    const afterTab = await geometry();
    assert(afterTab.full && afterTab.copy, `Tab hides the end of the latest answer at ${zoom}%: ${JSON.stringify(afterTab)}`);
    await page.keyboard.press("Tab");
    assert(await editor.evaluate(el => el === document.activeElement));
    assert.equal(await editor.inputValue(), draft);
    assert.equal(await editor.evaluate(el => el.selectionStart), caret);
    for (const selector of [".composer-icon-button", ".send-button"]) {
      assert(await page.locator(`.composer ${selector}`).evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }), `A composer control is obstructed at ${zoom}%: ${selector}`);
    }
  }
  assert.deepEqual(requests, [request]);
}
