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
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = v => socket.send(JSON.stringify(v));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: ids.map(thread) } });
    if (q.type === "readThread") {
      if (q.threadId === ids[0] || q.threadId === ids[3]) emit({ type: "error", operation: "readThread", viewId: q.viewId, message: "thread not found" });
      else emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
    }
    if (["sendMessage", "deleteThread", "archiveThread"].includes(q.type)) unexpected++;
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
  await page.reload(); await page.locator(".project-open").click(); await row(ids[1]).waitFor();
  assert.equal(await row(ids[0]).count(), 0); assert.equal(await row(ids[3]).count(), 0);
  assert.equal(await hide.count(), 0, "reconnecting reopened a hidden chat");
  assert.equal(await row(ids[2]).getAttribute("data-section"), "pinned");
  await select(ids[1]); await page.getByText("История hide-b", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Только для Б");
  assert.equal(unexpected, 0);
}
