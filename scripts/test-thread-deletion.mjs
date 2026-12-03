import assert from "node:assert/strict";

// All deletion requests terminate at this in-memory WebSocket; no real chat data.
export async function testThreadDeletion(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "delete-test", name: "Проверка удаления", mode: "local", projectPath: "/fixture/deletion" };
  const ids = new Set(["A", "B", "C"]), deletes = [];
  const item = id => ({ id, name: "Чат " + id, preview: id, cwd: profile.projectPath, updatedAt: 1, createdAt: 1, source: "cli", turns: [] });
  let emit, historyView, sends = 0;
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = message => socket.send(JSON.stringify(message));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [...ids].map(item) } });
      if (q.type === "readThread") {
        historyView = q.viewId;
        emit({ type: "thread", viewId: q.viewId, result: { thread: item(q.threadId) } });
      }
      if (q.type === "sendMessage") sends++;
      if (q.type === "deleteThread") deletes.push(q);
    });
  });
  const row = id => page.locator(`.thread-row[data-thread-id="${id}"]`);
  const dialog = page.getByRole("dialog", { name: "Удалить чат" });
  const menuDelete = page.getByRole("menuitem", { name: "Удалить", exact: true });
  const confirm = dialog.getByRole("button", { name: "Удалить", exact: true });
  const open = async id => { await row(id).locator(".thread-main").press("Shift+F10"); await menuDelete.click(); };
  const editor = page.locator(".composer textarea");
  await page.goto(base); await page.locator(".project-open").click(); await row("B").locator(".thread-main").click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  await editor.fill("Черновик Б");
  await open("A"); await dialog.press("Escape"); assert.equal(deletes.length, 0);
  assert(await row("A").locator(".thread-main").evaluate(el => el === document.activeElement));
  await open("A"); await confirm.click(); await row("A").getByRole("status").filter({ hasText: "Удаляю" }).waitFor();
  await row("A").click({ button: "right", position: { x: 2, y: 3 } }); assert(await menuDelete.isDisabled());
  await page.getByRole("menu", { name: "Действия с чатом" }).press("Escape");
  await editor.fill("Черновик Б изменён"); await open("C"); await confirm.click();
  await row("C").getByRole("status").waitFor();
  assert.deepEqual(deletes.map(q => q.threadId), ["A", "C"]);
  const [a, c] = deletes;
  const refuse = (q, message) => emit({ type: "error", operation: "deleteThread", viewId: q.viewId, message });
  refuse(a, "Отказ для А"); await row("A").getByRole("alert").filter({ hasText: "Отказ для А" }).waitFor();
  assert(await row("C").getByRole("status").isVisible());
  refuse(c, "Отказ для В"); await row("C").getByRole("alert").waitFor();
  emit({ type: "error", operation: "olderTurns", viewId: historyView, message: "Страница истории недоступна" });
  const unrelated = page.locator(".chat-errors").getByRole("alert").filter({ hasText: "Страница истории недоступна" });
  await unrelated.waitFor();
  await open("A"); await confirm.click(); await row("A").getByRole("status").waitFor();
  const retry = deletes.at(-1); assert.notEqual(retry.viewId, a.viewId);
  refuse(a, "Просроченный отказ"); // A late prior result cannot finish the retry.
  ids.delete("A"); emit({ type: "threadDeleted", threadId: "A", viewId: retry.viewId, archived: false });
  await row("A").waitFor({ state: "detached" });
  assert.equal(await page.getByText(/Отказ для А|Просроченный отказ/).count(), 0);
  assert(await unrelated.isVisible()); assert(await row("C").getByRole("alert").isVisible());
  assert.equal(await page.locator(".chat-title h1").textContent(), "Чат B");
  assert.equal(await editor.inputValue(), "Черновик Б изменён"); assert.equal(sends, 0);
  assert.deepEqual(deletes.map(q => q.threadId), ["A", "C", "A"]);
}
