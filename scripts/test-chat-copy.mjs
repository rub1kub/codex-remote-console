import assert from "node:assert/strict";

export async function testChatCopy(page, base, capture) {
  page.setDefaultTimeout(5000);
  const snippet = "\n  Текст для проверки.  \n\n";
  const answer = "Проверяем копирование\n\n```text\n" + snippet + "\n```";
  const profile = { id: "copy", name: "Копирование QA", mode: "local", projectPath: "/fixture/copy" };
  const thread = { id: "copy-chat", name: "Копирование", cwd: profile.projectPath, source: "cli", createdAt: 1, updatedAt: 1,
    turns: [{ id: "copy-turn", status: "completed", items: [{ type: "agentMessage", id: "copy-answer", text: answer }] }],
  };
  await page.addInitScript(() => {
    const calls = [];
    let value = "Содержимое до проверки";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: text => new Promise((resolve, reject) => calls.push({ text, resolve, reject })),
    } });
    window.fixtureCopy = {
      read: () => ({ value, writes: calls.map(call => call.text) }),
      settle(index, ok) {
        const call = calls[index];
        if (ok) { value = call.text; call.resolve(); }
        else call.reject(new Error("Тестовый отказ"));
      },
    };
  });
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const sends = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
    if (q.type === "sendMessage") sends.push(q);
  }));
  await page.clock.install();
  await page.goto(base); await page.locator(".project-open").click(); await page.locator(".thread-main").click();
  const editor = page.locator(".composer textarea"), draft = "Текст остаётся в черновике";
  await page.getByText("Проверяем копирование", { exact: true }).waitFor();
  await editor.fill(draft);
  const read = () => page.evaluate(() => window.fixtureCopy.read());
  const settle = (index, ok) => page.evaluate(([i, accepted]) => window.fixtureCopy.settle(i, accepted), [index, ok]);
  async function check(button, text, key, index) {
    const assertFocus = () => button.evaluate(el => el === document.activeElement);
    const waitForLabel = name => button.and(page.getByRole("button", { name, exact: true })).waitFor();
    const initial = await button.getAttribute("aria-label");
    const before = (await read()).value;
    await button.focus();
    await page.keyboard.press(key);
    await page.keyboard.press(key);
    assert.deepEqual((await read()).writes.slice(index), [text], "two activations queued more than one clipboard write");
    assert.equal(await button.getAttribute("aria-disabled"), "true");
    assert.equal(await button.getAttribute("aria-label"), "Копирую…");
    assert(await assertFocus());
    if (capture && index === 0) await capture(button, "chat-copy-pending");

    await settle(index, false);
    await waitForLabel("Не удалось скопировать");
    assert.equal((await read()).value, before);
    assert(await assertFocus());
    await page.keyboard.press(key);
    assert.deepEqual((await read()).writes.slice(index), [text, text]);
    await page.clock.fastForward(2000);
    assert.equal(await button.getAttribute("aria-label"), "Копирую…", "the previous reset fired during a retry");
    await settle(index + 1, true);
    await waitForLabel("Скопировано");
    assert.equal((await read()).value, text);
    assert(await assertFocus());
    await page.clock.fastForward(2000);
    await waitForLabel(initial);
  }
  await check(page.locator(".code-block-copy"), snippet, "Enter", 0);
  await check(page.locator(".reply-copy"), answer, "Space", 2);
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sends, []);
}
