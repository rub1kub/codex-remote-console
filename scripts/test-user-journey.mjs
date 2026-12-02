import assert from "node:assert/strict";

// No real servers, credentials, Git writes or model turns. Delay selected
// replies to catch lost input and actions completing in the wrong view.
export async function testUserJourney(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "audit", name: "Учебный проект", mode: "local", projectPath: "/fixture", codexBin: "codex" };
  const thread = id => ({ id, name: id, cwd: "/fixture", createdAt: 10, updatedAt: 10, status: "idle", preview: id, source: "cli" });
  const reads = [];
  const requests = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false } } }));
  await page.route("**/api/thread-metadata", r => r.fulfill({ json: { threadMetadata: { A: { title: "Заметки" } }, threadOrders: {} } }));
  await page.routeWebSocket("**/ws", s => s.onMessage(raw => {
    const q = JSON.parse(raw), emit = v => s.send(JSON.stringify(v));
    requests.push(q);
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: q.archived || q.searchTerm ? [] : [thread("A")] } });
    if (q.type === "archiveThread") emit({ type: "threadDeleted", threadId: q.threadId, archived: false, archiveError: "test refusal" });
    if (q.type === "readThread") {
      reads.push(q.threadId);
      emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
    }
  }));
  await page.addInitScript(() => localStorage.setItem("codex-remote-workspace-state", JSON.stringify({
    version: 1, data: { tasks: [{ id: "task", profileId: "audit", threadId: "Unlisted", title: "Прежняя задача",
      status: "completed", createdAt: 10, updatedAt: 10 }], drafts: {}, openTabs: [], activeChatKey: null }
  })));
  const byButton = name => page.getByRole("button", { name, exact: true });
  const palette = async label => {
    await byButton("Команды").click();
    await page.getByPlaceholder("Что сделать?").fill(label);
    await page.locator(".command-item").filter({ has: page.getByText(label, { exact: true }) }).click();
  };
  const dialog = label => page.getByRole("dialog", { name: label, exact: true });
  await page.goto(base);
  const search = page.getByPlaceholder("Поиск чатов");
  await byButton("Подключить «Учебный проект»").waitFor();
  assert(await search.isDisabled(), "offline sidebar accepts a search it cannot execute");
  await byButton("Добавить проект").first().click();
  await page.getByText("Параметры Codex", { exact: true }).click();
  const commands = page.getByLabel(/Быстрые команды проекта/);
  await commands.pressSequentially("git status");
  await commands.press("Enter"); await commands.pressSequentially("npm test");
  assert.equal(await commands.inputValue(), "git status\nnpm test");
  await page.keyboard.press("Escape"); await page.locator("form.profile-modal").waitFor({ state: "detached" });
  await byButton("Подключить «Учебный проект»").click();
  const row = page.locator(".thread-main").filter({ hasText: "Заметки" });
  await row.waitFor();
  await search.fill("заметки");
  await page.waitForFunction(() => document.querySelector(".thread-main")?.textContent.includes("Заметки"));
  await row.click(); await page.locator(".chat-title h1", { hasText: "Заметки" }).waitFor();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Архивировать" }).click();
  await page.getByText(/Не удалось архивировать чат/).first().waitFor();
  assert(await row.isVisible(), "archive failure removed the original chat");
  await search.fill("не найдено");
  await page.getByText("По этому запросу чаты не найдены.").waitFor();
  await page.keyboard.press("Control+j");
  const tasks = dialog("Центр задач");
  await tasks.waitFor();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    assert(await tasks.evaluate(el => el.contains(document.activeElement)), "focus escaped the task dialog");
  }
  await page.keyboard.press("Escape"); await tasks.waitFor({ state: "detached" });
  await byButton("Задачи").click();
  await page.getByText("Прежняя задача", { exact: true }).click();
  await page.locator(".chat-title h1", { hasText: "Unlisted" }).waitFor();
  assert(reads.includes("Unlisted"), "task navigation depended on filtered sidebar results");

  await palette("Команды проекта");
  await page.keyboard.press("Escape"); await dialog("Команды проекта").waitFor({ state: "detached" });
  const listing = { currentPath: ".", entries: [] };
  let resolveTree;
  const delayedTree = new Promise(resolve => { resolveTree = resolve; });
  await page.route("**/api/project/tree", route => { resolveTree(route); });
  await palette("Файлы проекта"); const firstTree = await delayedTree;
  await byButton("Закрыть файлы проекта").click();
  const treeFinished = page.waitForResponse("**/api/project/tree");
  await firstTree.fulfill({ json: { listing } }); await treeFinished;
  await page.unroute("**/api/project/tree");
  await page.route("**/api/project/tree", r => r.fulfill({ json: { listing } }));
  await palette("Файлы проекта");
  let resolveSearch;
  const pending = new Promise(resolve => { resolveSearch = resolve; });
  await page.route("**/api/project/files", r => { resolveSearch(r); });
  const filename = page.getByPlaceholder("Поиск файлов");
  await filename.fill("старый"); await filename.press("Enter");
  const searchRoute = await pending;
  await byButton("Очистить поиск файлов").click();
  const searchFinished = page.waitForResponse("**/api/project/files");
  await searchRoute.fulfill({ json: { files: [{ path: "old.md" }] } }); await searchFinished;
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(".file-tree-row", { hasText: "old.md" }).count(), 0);
  await page.keyboard.press("Escape"); await dialog("Файлы проекта").waitFor({ state: "detached" });

  const branch = { head: "main", oid: "fixture", upstream: null, ahead: 0, behind: 0 };
  const files = Array.from({ length: 101 }, (_, i) => ({ path: `file-${i}`, kind: "ordinary", indexStatus: ".", worktreeStatus: "M", unstaged: true, staged: false }));
  const batches = [];
  await page.route("**/api/project/git/status", r => r.fulfill({ json: { status: { branch, files } } }));
  await page.route("**/api/project/git/branches", r => r.fulfill({ json: { branches: [] } }));
  await page.route("**/api/project/git/stage", r => {
    const paths = r.request().postDataJSON().paths;
    batches.push(paths);
    for (const f of files.filter(f => paths.includes(f.path))) { f.staged = true; f.unstaged = false; }
    return r.fulfill({ json: { status: { branch, files } } });
  });
  await page.keyboard.press("Control+Shift+g");
  await page.getByLabel("Выбрать все").check();
  await byButton("В индекс 101").click();
  await page.getByText("Добавлено в индекс: 101.").waitFor();
  assert.deepEqual(batches.map(b => b.length), [100, 1]);
  let finishReload, loads = 0;
  const reload = new Promise(resolve => { finishReload = resolve; });
  const fixture = { file: { exists: true, content: "Initial", revision: "abc", size: 7 } };
  await page.route("**/api/project/instructions", r => ++loads === 1 ? r.fulfill({ json: fixture }) : finishReload(r));
  await page.getByRole("tab", { name: "Инструкции" }).click();
  const editor = page.getByLabel("Содержимое AGENTS.md");
  await editor.waitFor();
  await byButton("Загрузить AGENTS.md заново").click(); const loading = await reload;
  assert(!(await editor.isEditable()), "typing during reload would be lost");
  await loading.fulfill({ json: fixture });
  await page.waitForFunction(() => !document.querySelector(".project-workbench-editor")?.readOnly);
  assert(requests.every(q => !["sendMessage", "deleteThread"].includes(q.type)));
  console.log("user journeys: projects, keyboard, chat aliases, failed archive, tasks, files and workbench: ok");
}
