import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testArchivedTaskChat(page, base, capture) {
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: 574, height: 414 }); // 860×620 at 150%.
  const profile = { id: "archive-qa", mode: "local", name: "Проверка архива", projectPath: "/fixture" };
  const thread = id => ({ id, name: "Чат " + id, cwd: profile.projectPath, source: "cli", updatedAt: 1, createdAt: 1,
    turns: [{ id: "turn-" + id, status: "completed", items: [{ id: "msg-" + id, type: "agentMessage", text: "История " + id }] }] });
  await page.addInitScript(p => localStorage.setItem("codex-remote-workspace-state", JSON.stringify({
    version: 1, data: { tasks: [{ id: "done", profileId: p, threadId: "A", title: "Задача А", status: "completed",
      createdAt: 1, updatedAt: 2, completedAt: 2 },
      { id: "orphan", profileId: "removed", threadId: "B", title: "Задача удалённого проекта",
        path: "/fixture/removed", status: "completed", createdAt: 1, updatedAt: 3, unread: true }],
      drafts: {}, openTabs: [], activeChatKey: null }
  })), profile.id);
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "dark", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  const actions = [], destinations = [];
  const mutations = new EventEmitter();
  let archived = false;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect" || q.type === "readThread") destinations.push(q.profileId || q.threadId);
    if (q.type === "connect" && q.profileId === profile.id) emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") {
      const ids = q.archived ? (archived ? ["A"] : []) : archived ? ["B"] : ["A", "B"];
      emit({ type: "threads", viewId: q.viewId, result: { data: ids.map(thread) } });
    }
    if (["archiveThread", "unarchiveThread", "deleteThread", "sendMessage", "newThread"].includes(q.type)) actions.push(q.type);
    if (q.type === "archiveThread" || q.type === "unarchiveThread") {
      assert.equal(q.threadId, "A");
      mutations.emit("request", () => {
        archived = q.type === "archiveThread";
        emit({ type: "threadDeleted", threadId: q.threadId, archived, restored: !archived });
      });
    }
    if (q.type === "readThread" || q.type === "newThread") emit({ type: "thread", viewId: q.viewId,
      result: { thread: thread(q.type === "newThread" ? "C" : q.threadId) } });
  }));
  await page.goto(base); await page.locator(".project-open").click();
  const row = id => page.locator(`[data-thread-id="${id}"] .thread-main`);
  const focusVisible = locator => locator.evaluate(el => el === document.activeElement && el.matches(":focus-visible"));
  const action = async name => {
    const pending = once(mutations, "request", { signal: AbortSignal.timeout(5000) });
    await row("A").press("Shift+F10");
    const menu = page.getByRole("menu", { name: "Действия с чатом" });
    await menu.getByRole("menuitem", { name, exact: true }).press("Enter");
    await menu.waitFor({ state: "detached" });
    const [acknowledge] = await pending;
    assert(await focusVisible(row("A")), "Closing the menu while the server waits must return focus to A");
    return acknowledge;
  };
  await row("B").click(); await page.getByText("История B", { exact: true }).waitFor();
  const editor = page.locator(".composer textarea"); await editor.fill("Продолжить Б");
  (await action("Архивировать"))();
  await row("A").waitFor({ state: "detached" });
  const focusMoved = await focusVisible(row("B"));
  await capture?.(page.locator(".app-shell"), focusMoved ? "s233-archive-focus-fixed" : "s233-archive-focus-before");
  assert(focusMoved, "Archiving the focused row loses focus instead of handing it to the remaining chat");
  assert.equal(await row("B").getAttribute("aria-current"), "true");
  assert.equal(await editor.inputValue(), "Продолжить Б");
  await page.keyboard.press("Control+j");
  const center = page.getByRole("dialog", { name: "Центр задач" });
  await center.getByRole("tab", { name: /Готово/ }).click();
  const orphan = center.getByRole("button", { name: /Задача удалённого проекта/ });
  const before = [...destinations];
  assert.match(await orphan.innerText(), /Проекта нет в списке/, "a missing profile should be identified before activation");
  await orphan.press("Enter");
  await orphan.getByText(/\/fixture\/removed/).waitFor();
  assert.equal(await orphan.getAttribute("aria-expanded"), "true");
  assert.deepEqual(destinations, before, "inspecting a missing profile must not switch project or open a same-ID chat");
  assert.equal(await editor.inputValue(), "Продолжить Б");
  await center.getByRole("button", { name: /Задача А/ }).click();
  await page.getByText("История A", { exact: true }).waitFor();
  assert.equal(await row("A").count(), 0, "reading an archived chat inserted it into the active list");
  assert.deepEqual(actions, ["archiveThread"]);
  await row("B").click(); await page.getByText("История B", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Продолжить Б");
  await page.getByRole("button", { name: "Открыть архив" }).click(); await row("A").waitFor();
  (await action("Восстановить"))(); await row("A").waitFor({ state: "detached" });
  assert(await focusVisible(page.getByPlaceholder("Поиск в архиве")), "Restoring the last archived row must keep focus in the sidebar");
  await page.getByRole("button", { name: "Показать активные чаты" }).click(); await row("A").waitFor();

  const acknowledge = await action("Архивировать");
  await editor.press("Home"); await editor.press("ArrowRight");
  const caret = await editor.evaluate(el => el.selectionStart);
  acknowledge(); await row("A").waitFor({ state: "detached" });
  assert(await editor.evaluate(el => el === document.activeElement), "A late archive acknowledgement must not steal focus from the editor");
  assert.equal(await editor.evaluate(el => el.selectionStart), caret);
  assert.equal(await editor.inputValue(), "Продолжить Б");

  await page.getByRole("button", { name: "Новый диалог", exact: true }).click(); await row("C").waitFor();
  assert.deepEqual(actions, ["archiveThread", "unarchiveThread", "archiveThread", "newThread"]);
}
