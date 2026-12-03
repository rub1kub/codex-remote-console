import assert from "node:assert/strict";

export async function testArchivedTaskChat(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "archive-qa", mode: "local", name: "Проверка архива", projectPath: "/fixture" };
  const thread = id => ({ id, name: "Чат " + id, cwd: profile.projectPath, source: "cli", updatedAt: 1, createdAt: 1,
    turns: [{ id: "turn-" + id, status: "completed", items: [{ id: "msg-" + id, type: "agentMessage", text: "История " + id }] }] });
  await page.addInitScript(p => localStorage.setItem("codex-remote-workspace-state", JSON.stringify({
    version: 1, data: { tasks: [{ id: "done", profileId: p, threadId: "A", title: "Задача А", status: "completed",
      createdAt: 1, updatedAt: 2, completedAt: 2 }], drafts: {}, openTabs: [], activeChatKey: null }
  })), profile.id);
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  const actions = [];
  let archived = false;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") {
      const ids = q.archived ? (archived ? ["A"] : []) : archived ? ["B"] : ["A", "B"];
      emit({ type: "threads", viewId: q.viewId, result: { data: ids.map(thread) } });
    }
    if (["archiveThread", "unarchiveThread", "deleteThread", "sendMessage", "newThread"].includes(q.type)) actions.push(q.type);
    if (q.type === "archiveThread" || q.type === "unarchiveThread") {
      archived = q.type === "archiveThread";
      emit({ type: "threadDeleted", threadId: q.threadId, archived, restored: !archived });
    }
    if (q.type === "readThread" || q.type === "newThread") emit({ type: "thread", viewId: q.viewId,
      result: { thread: thread(q.type === "newThread" ? "C" : q.threadId) } });
  }));
  await page.goto(base); await page.locator(".project-open").click();
  const row = id => page.locator(`[data-thread-id="${id}"] .thread-main`);
  const action = async name => {
    await row("A").press("Shift+F10");
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await row("B").click(); await page.getByText("История B", { exact: true }).waitFor();
  const editor = page.locator(".composer textarea"); await editor.fill("Продолжить Б");
  await action("Архивировать"); await row("A").waitFor({ state: "detached" });
  await page.keyboard.press("Control+j");
  const center = page.getByRole("dialog", { name: "Центр задач" });
  await center.getByRole("tab", { name: /Готово/ }).click();
  await center.getByRole("button", { name: /Задача А/ }).click();
  await page.getByText("История A", { exact: true }).waitFor();
  assert.equal(await row("A").count(), 0, "reading an archived chat inserted it into the active list");
  assert.deepEqual(actions, ["archiveThread"]);
  await row("B").click(); await page.getByText("История B", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Продолжить Б");
  await page.getByRole("button", { name: "Открыть архив" }).click(); await row("A").waitFor();
  await action("Восстановить"); await row("A").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Показать активные чаты" }).click(); await row("A").waitFor();
  await page.getByRole("button", { name: "Новый диалог", exact: true }).click(); await row("C").waitFor();
  assert.deepEqual(actions, ["archiveThread", "unarchiveThread", "newThread"]);
}
