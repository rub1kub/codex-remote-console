import assert from "node:assert/strict";

export async function testNewChatDraft(page, url) {
  page.setDefaultTimeout(5000);
  const profile = { id: "create", name: "Новые чаты QA", mode: "local", projectPath: "/fixture/create" };
  const thread = id => ({ id, name: id, preview: id, cwd: profile.projectPath, updatedAt: 10, createdAt: 10, source: "cli", turns: [] });
  const entries = ["Исходный", "Другой"].map(thread), creates = [], sends = [];
  let emit;
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: entries } });
      if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      if (q.type === "newThread") creates.push(q);
      if (q.type === "sendMessage") {
        sends.push(q);
        emit({ type: "error", operation: "sendMessage", notSent: true, clientTaskId: q.clientTaskId, message: "Тест получил вложения" });
      }
    });
  });
  const finish = name => {
    const item = thread(name); entries.push(item);
    emit({ type: "notification", message: { method: "thread/started", params: { thread: item } } });
    emit({ type: "thread", viewId: creates.at(-1).viewId, result: { thread: item } });
  };
  const editor = page.locator(".composer textarea"), send = page.locator(".composer .send-button");
  const create = page.getByRole("button", { name: "Новый диалог", exact: true });
  const chip = name => page.getByRole("button", { name: "Убрать вложение: " + name });
  const attach = name => page.locator('.composer input[type="file"]').setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("content:" + name) });
  const opened = name => page.locator(".chat-title h1", { hasText: name }).waitFor();
  const select = async name => {
    await page.locator(".thread-main").filter({ hasText: name }).click(); await opened(name);
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  };
  await page.goto(url); await page.locator(".project-open").click(); await select("Исходный");
  await editor.fill("Старый черновик"); await attach("old.txt"); await chip("old.txt").waitFor();
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      if (this.name === "slow.txt") await new Promise(resolve => { window.finishRead = resolve; });
      return read.call(this);
    };
  });
  await create.dblclick(); await page.getByRole("heading", { name: "Создаю диалог" }).waitFor();
  assert(await create.isDisabled()); assert.equal(creates.length, 1);
  await editor.fill("Первая задача"); await attach("first.txt"); await chip("first.txt").waitFor();
  await attach("slow.txt"); await page.waitForFunction(() => !!window.finishRead);
  finish("Созданный"); await opened("Созданный"); await chip("first.txt").waitFor();
  assert(await send.isDisabled()); await editor.press("Enter");
  await page.evaluate(() => window.finishRead()); await chip("slow.txt").waitFor();
  assert.equal(await editor.inputValue(), "Первая задача"); assert.equal(sends.length, 0);
  await editor.press("Enter"); await page.getByRole("alert").filter({ hasText: "Тест получил вложения" }).waitFor();
  assert.equal(sends.length, 1); assert.equal(sends[0].threadId, "Созданный");
  const text = sends[0].input.map(item => item.text ?? "").join("\n");
  assert(text.includes("content:first.txt") && text.includes("content:slow.txt") && !text.includes("old.txt"));
  await select("Исходный"); assert.equal(await editor.inputValue(), "Старый черновик"); await chip("old.txt").waitFor();
  await create.click(); await page.getByRole("heading", { name: "Создаю диалог" }).waitFor();
  assert.equal(await editor.inputValue(), ""); assert.equal(await page.locator(".attachment-chip").count(), 0);
  await editor.fill("Повторить создание"); await attach("retry.txt"); await chip("retry.txt").waitFor();
  emit({ type: "error", operation: "newThread", viewId: creates.at(-1).viewId, message: "Тестовый отказ создания" });
  await page.getByRole("alert").filter({ hasText: "Тестовый отказ создания" }).waitFor();
  await create.click(); await page.getByRole("heading", { name: "Создаю диалог" }).waitFor();
  assert.equal(creates.length, 3); await chip("retry.txt").waitFor(); finish("После повтора");
  await opened("После повтора"); assert.equal(await editor.inputValue(), "Повторить создание"); await chip("retry.txt").waitFor();
  assert.equal(await page.getByRole("alert").filter({ hasText: "Тестовый отказ создания" }).count(), 0);
  await create.click(); await page.getByRole("heading", { name: "Создаю диалог" }).waitFor();
  await editor.fill("Фоновый черновик"); await attach("background.txt"); await chip("background.txt").waitFor();
  await select("Другой"); await editor.fill("Не трогать"); finish("Фоновый чат");
  await page.locator(".thread-main").filter({ hasText: "Фоновый чат" }).waitFor();
  assert.equal(await editor.inputValue(), "Не трогать"); assert.equal(await page.locator(".attachment-chip").count(), 0);
  await select("Фоновый чат"); assert.equal(await editor.inputValue(), "Фоновый черновик"); await chip("background.txt").waitFor();
  // Reload the actual document before the debounced workspace write can fire.
  await select("Другой"); await editor.fill("Независимый черновик");
  await select("Исходный"); await editor.fill("Сохранённое начало");
  await page.waitForFunction(() => localStorage.getItem("codex-remote-workspace-state")?.includes("Сохранённое начало"));
  async function reloadWithEdit(value) {
    await editor.fill(value); await page.reload();
    await page.locator(".project-open").click(); await select("Исходный");
    assert.equal(await editor.inputValue(), value, "reload must retain the latest edit, including an explicit clear");
    await select("Другой"); assert.equal(await editor.inputValue(), "Независимый черновик");
  }
  await reloadWithEdit("Сохранённое начало и свежий хвост");
  await select("Исходный"); await reloadWithEdit("");
  assert.equal(sends.length, 1);
}
