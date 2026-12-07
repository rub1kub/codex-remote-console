import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testThreadHiding(page, base) {
  page.setDefaultTimeout(4500);
  const created = await page.request.post(base + "/api/profiles", { data: { name: "Проверка скрытия", mode: "local", projectPath: "/fixture/hiding" } });
  assert(created.ok()); const { profile } = await created.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  const ids = ["hide-a", "hide-b", "hide-c", "hide-d"];
  const thread = id => ({ id, name: "Чат " + id, preview: id, cwd: profile.projectPath, updatedAt: 1, createdAt: 1, source: "cli",
    turns: [{ id: "turn-" + id, status: "completed", items: [{ type: "agentMessage", id: "reply-" + id, text: "История " + id }] }] });
  let unexpected = 0, count = 0;
  const reads = [], unavailable = new Set([ids[0], ids[3]]);
  let listRecoveredChat = true;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = v => socket.send(JSON.stringify(v));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data:
      (q.archived ? [] : ids.filter(id => id !== ids[3] || listRecoveredChat)).map(thread) } });
    if (q.type === "readThread") {
      reads.push(q.threadId);
      if (unavailable.has(q.threadId)) emit({ type: "error", operation: "readThread", viewId: q.viewId, message: "thread not found" });
      else emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
    }
    if (["sendMessage", "deleteThread", "archiveThread", "unarchiveThread"].includes(q.type)) unexpected++;
  }));
  const pending = new EventEmitter();
  await page.route("**/api/thread-metadata/hide-a", r => { count++; pending.emit("request", r); });
  const row = id => page.locator(`[data-thread-id="${id}"]`);
  const select = id => row(id).locator(".thread-main").click();
  const hide = page.getByRole("button", { name: "Скрыть", exact: true });
  const editor = page.locator(".composer textarea"), title = page.locator(".chat-title h1");
  const metadata = async () => (await (await page.request.get(base + "/api/thread-metadata")).json()).threadMetadataByProfile[profile.id];
  const startHide = async () => {
    await select(ids[0]); await hide.waitFor();
    const route = once(pending, "request", { signal: AbortSignal.timeout(4500) }).then(([r]) => r);
    await hide.click(); return route;
  };
  await page.goto(base); await page.locator(".project-open").click();
  const refused = await startHide();
  await select(ids[1]); await page.getByText("История hide-b", { exact: true }).waitFor();
  await editor.fill("Только для Б");
  const pin = row(ids[2]).getByRole("button", { name: "Закрепить чат", exact: true });
  const saved = page.waitForResponse(r => r.url().endsWith("/api/thread-metadata/hide-c") && r.request().method() === "PATCH");
  await pin.click(); assert((await saved).ok());
  await refused.fulfill({ status: 403, json: { error: "Тестовый отказ скрытия А" } });
  await page.getByText(/Тестовый отказ скрытия А/).first().waitFor();
  assert.equal(await title.textContent(), "Чат hide-b", "a refused hide changed the selected chat");
  assert.equal(await row(ids[2]).getAttribute("data-section"), "pinned");
  assert.equal(await editor.inputValue(), "Только для Б");
  assert.equal((await metadata())[ids[2]].pinned, true);
  const retry = await startHide();
  assert(await hide.isDisabled(), "a second hide is available before the first settles");
  await select(ids[1]); await retry.fulfill({ response: await retry.fetch() });
  await row(ids[0]).waitFor({ state: "detached" });
  assert.equal(await title.textContent(), "Чат hide-b");
  await page.getByText("История hide-b", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Только для Б");
  assert.equal((await metadata())[ids[0]].hidden, true);
  assert.equal(count, 2);
  // A confirmed hide without navigation must not move this draft to the new-chat composer.
  await select(ids[3]); await hide.waitFor(); await editor.fill("Только для Д");
  await hide.click(); await row(ids[3]).waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), "");
  unavailable.delete(ids[3]);
  listRecoveredChat = false; // the restored history is not on the current page yet
  await page.reload(); await page.locator(".project-open").click(); await row(ids[1]).waitFor();
  assert.equal(await row(ids[0]).count(), 0); assert.equal(await row(ids[3]).count(), 0);
  assert.equal(await hide.count(), 0, "reconnecting reopened a hidden chat");
  assert.equal(await row(ids[2]).getAttribute("data-section"), "pinned");
  await select(ids[1]); await page.getByText("История hide-b", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Только для Б");

  const opener = page.getByRole("button", { name: "Скрытые чаты", exact: true });
  assert(await opener.isVisible(), "there is no way to return a hidden chat");
  await opener.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Скрытые чаты" });
  const restore = dialog.getByRole("button", { name: "Вернуть в список: Чат hide-d", exact: true });
  const before = reads.slice();
  let attempts = 0;
  await page.route("**/api/thread-metadata/hide-d", async route => {
    assert.deepEqual(route.request().postDataJSON(), { profileId: profile.id, hidden: false });
    if (++attempts === 1) return route.fulfill({ status: 409, json: { error: "Тестовый отказ возврата" } });
    const response = await route.fetch();
    assert(response.ok());
    listRecoveredChat = true;
    await route.fulfill({ response });
  });
  await restore.press("Enter");
  await dialog.getByRole("alert").getByText(/Тестовый отказ возврата/).waitFor();
  assert.equal((await metadata())[ids[3]].hidden, true);
  assert.equal(await row(ids[3]).count(), 0);
  await restore.press("Enter"); await restore.waitFor({ state: "detached" });
  await dialog.getByRole("status").getByText(/больше не скрыт/).waitFor();
  assert(!(await metadata())[ids[3]]?.hidden);
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert(await opener.evaluate(el => el === document.activeElement));
  await row(ids[3]).waitFor();
  assert.deepEqual(reads, before, "restoring visibility read a transcript without selection");
  assert.equal(await editor.inputValue(), "Только для Б");
  await select(ids[3]); await page.getByText("История hide-d", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Только для Д");
  assert.deepEqual(reads, [...before, ids[3]]);
  assert.equal(unexpected, 0);
}
