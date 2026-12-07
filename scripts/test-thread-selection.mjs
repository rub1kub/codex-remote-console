import assert from "node:assert/strict";

export async function testThreadSelection(page, base, capture) {
  page.setDefaultTimeout(5000);
  const profile = { id: "history-click", name: "История", projectPath: "/fixture/read", mode: "local" };
  const threads = ["A", "B"].map(id => ({
    id, name: "Чат " + id, cwd: profile.projectPath, updatedAt: 42, createdAt: 1, source: "cli", preview: ""
  }));
  const reads = [], sends = [];
  let emit;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw);
    emit = obj => socket.send(JSON.stringify(obj));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: threads } });
    if (q.type === "readThread") reads.push(q);
    if (q.type === "sendMessage") sends.push(q);
  }));
  const reply = (q, revision = "исходная") => emit({ type: "thread", viewId: q.viewId, result: {
    thread: { ...threads.find(t => t.id === q.threadId), turns: Array.from({ length: 20 }, (_, i) => ({
      id: "turn-" + i, status: "completed", items: [
        { type: "userMessage", id: "question-" + i, content: [{ type: "text", text: "Вопрос " + i }] },
        { type: "agentMessage", id: "answer-" + i, text: q.threadId + " " + revision + " " + i }
      ]
    })) }
  } });
  await page.goto(base);
  await page.locator(".project-open").click();
  const row = id => page.locator('[data-thread-id="' + id + '"] .thread-main');
  const editor = page.locator(".composer textarea"), region = page.getByRole("region", { name: "История чата" });
  const loading = page.getByRole("heading", { name: "Загружаю чат" });
  const sequence = () => reads.map(q => q.threadId);
  await row("A").dblclick(); await loading.waitFor();
  assert.deepEqual(sequence(), ["A"], "double-click restarted a pending history read");
  reply(reads[0]);
  await region.getByText("A исходная 0", { exact: true }).waitFor();
  await editor.fill("Черновик");
  const top = await region.evaluate(el => (el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2)));
  assert(top > 0);
  await row("A").click(); await row("A").press("Enter");
  assert.deepEqual(sequence(), ["A"]);
  assert.equal(await loading.count(), 0);
  assert.equal(await region.evaluate(el => el.scrollTop), top);
  assert.equal(await editor.inputValue(), "Черновик");
  await row("A").press("Shift+F10");
  await page.getByRole("menuitem", { name: "Обновить историю" }).click(); await loading.waitFor();
  assert.deepEqual(sequence(), ["A", "A"]); reply(reads[1], "новая");
  await region.getByText("A новая 0", { exact: true }).waitFor();
  await row("B").click(); await loading.waitFor();
  assert.deepEqual(sequence(), ["A", "A", "B"]);
  emit({ type: "error", operation: "readThread", viewId: reads[2].viewId, message: "Тестовый отказ чтения" });
  await page.getByRole("button", { name: "Повторить загрузку", exact: true }).click(); await loading.waitFor();
  assert.deepEqual(sequence(), ["A", "A", "B", "B"]); reply(reads[3]);
  await region.getByText("B исходная 0", { exact: true }).waitFor();
  await row("A").click(); await loading.waitFor();
  assert.deepEqual(sequence(), ["A", "A", "B", "B", "A"]); reply(reads[4], "последняя");
  await region.getByText("A последняя 0", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Черновик");

  const container = id => page.locator(`[data-thread-id="${id}"]`);
  const styleOf = target => target.evaluate(el => {
    const style = getComputedStyle(el);
    return { outline: style.outlineStyle, width: style.outlineWidth, bg: style.backgroundColor };
  });
  await editor.hover(); await editor.focus();
  assert.notEqual((await styleOf(container("A"))).bg, (await styleOf(container("B"))).bg);
  assert.equal((await styleOf(container("A"))).outline, "none", "normal selection should not gain a border");
  await page.emulateMedia({ forcedColors: "active" });
  assert(await page.evaluate(() => matchMedia("(forced-colors: active)").matches));
  const marker = await styleOf(container("A"));
  assert.equal(marker.outline, "dashed", "the current chat loses its marker in forced colors");
  assert(Number.parseFloat(marker.width) >= 2);
  assert.equal((await styleOf(container("B"))).outline, "none");
  assert.equal(await row("A").getAttribute("aria-current"), "true");
  assert.equal(await row("B").getAttribute("aria-current"), null);
  await page.keyboard.press("Tab"); await row("B").focus();
  assert(await row("B").evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
  const focus = await styleOf(row("B"));
  assert.equal(focus.outline, "solid"); assert(Number.parseFloat(focus.width) >= 2);
  await capture?.(page.locator(".thread-list"), "s143-forced-colors-selection");
  assert.deepEqual(sequence(), ["A", "A", "B", "B", "A"], "looking at another chat must not change the selection");

  await row("B").press("Enter"); await loading.waitFor(); reply(reads[5], "выбранная");
  await region.getByText("B выбранная 0", { exact: true }).waitFor();
  assert.equal(await row("B").getAttribute("aria-current"), "true");
  assert.equal((await styleOf(container("B"))).outline, "dashed");
  assert.equal((await styleOf(container("A"))).outline, "none");
  await row("A").press("Enter"); await loading.waitFor(); reply(reads[6], "вернулась");
  await region.getByText("A вернулась 0", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Черновик");
  assert.deepEqual(sends, []);
}
