import assert from "node:assert/strict";

export async function testComposerSizing(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "composer-sizing", mode: "local", name: "Редактор", projectPath: "/fixture/composer" };
  const turns = Array.from({ length: 10 }, (_, n) => ({ id: `turn-${n}`, status: "completed", items: [
    { type: "userMessage", id: `q-${n}`, content: [{ type: "text", text: `Вопрос ${n}` }] },
    { type: "agentMessage", id: `a-${n}`, text: `Ответ ${n}` },
  ] }));
  const thread = { id: "draft", name: "Размер черновика", cwd: profile.projectPath, createdAt: 1, updatedAt: 1, source: "cli", turns };
  const sent = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false, enterToSend: true, theme: "dark",
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
    if (q.type === "sendMessage") sent.push(q);
  }));
  await page.setViewportSize({ width: 860, height: 620 });
  await page.goto(base);
  await page.locator(".project-open").click();
  await page.locator(".thread-main").click();

  const composer = page.locator(".composer"), editor = composer.locator("textarea");
  const history = page.getByRole("region", { name: "История чата" });
  await history.getByText("Ответ 9", { exact: true }).waitFor();
  const geometry = () => editor.evaluate(el => ({ height: el.clientHeight, total: el.scrollHeight, top: el.scrollTop }));
  const waitForTail = () => page.waitForFunction(() => {
    const el = document.querySelector(".messages");
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
  });
  const reachable = button => button.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return !el.disabled && el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
  const assertControls = async () => {
    for (const button of [composer.locator(".composer-icon-button"), composer.locator(".composer-settings-control"), composer.locator(".send-button")]) {
      assert(await reachable(button), "a composer control is obstructed");
    }
  };

  await waitForTail();
  const empty = await geometry();
  assert.equal(empty.height, empty.total);
  const shortLines = Array.from({ length: 5 }, (_, n) => `Строка ${n + 1}`);
  await editor.focus();
  for (const [n, line] of shortLines.entries()) {
    if (n) await editor.press("Shift+Enter");
    await page.keyboard.insertText(line);
  }
  assert.equal(await editor.inputValue(), shortLines.join("\n"));
  const short = await geometry();
  assert(short.height > empty.height && Math.abs(short.total - short.height) <= 1,
    `five lines need scrolling: ${JSON.stringify(short)}`);
  await assertControls();
  await waitForTail();
  if (capture) await capture(composer, "composer-five-lines-dark");

  const long = Array.from({ length: 20 }, (_, n) => `Строка ${n + 1}`).join("\n");
  const selectAll = process.platform === "darwin" ? "Meta+A" : "Control+A";
  await editor.press(selectAll);
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(long);
  await waitForTail();
  await editor.press(selectAll);
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(long.replaceAll("Строка", "Заметка"));
  await waitForTail();

  const follow = page.getByRole("button", { name: "К последнему сообщению" });
  const readingPosition = await history.evaluate(el => { el.scrollTop = 100; return el.scrollTop; });
  await follow.waitFor();
  await editor.fill("");
  await page.keyboard.insertText(long);
  assert.equal(await editor.inputValue(), long);
  const tall = await geometry();
  assert(tall.height > short.height && tall.height <= 160 && tall.total > tall.height);
  assert.equal(await history.evaluate(el => el.scrollTop), readingPosition, "draft growth moved the reading position");
  await assertControls();

  await editor.press(process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Home");
  assert.equal((await geometry()).top, 0, "keyboard cannot reach the first line");
  await editor.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  const end = await geometry();
  assert(end.total - end.height - end.top <= 1, "keyboard cannot reach the last line");

  await page.setViewportSize({ width: 430, height: 310 });
  assert((await geometry()).height < tall.height, "the composer grows too tall for the zoomed viewport");
  await assertControls();
  await page.setViewportSize({ width: 860, height: 620 });
  await follow.press("Enter");
  await editor.fill("");
  assert.deepEqual(await geometry(), empty);
  await waitForTail();
  assert.deepEqual(sent, []);
}
