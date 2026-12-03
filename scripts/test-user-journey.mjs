import assert from "node:assert/strict";
import { paint } from "./test-control-states.mjs";

export async function testPaletteComposition(page, url) {
  await page.goto(url);
  await page.keyboard.press("Control+k");
  const search = page.getByPlaceholder("Что сделать?");
  await search.fill("Настройки");
  for (const [key, isComposing, keyCode] of [
    ["Enter", true, 13], ["Enter", false, 229], ["ArrowDown", true, 40], ["Escape", true, 27]
  ]) {
    const untouched = await search.evaluate((el, init) => {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      return el.dispatchEvent(event) && el.isConnected && document.activeElement === el;
    }, { key, isComposing, keyCode });
    assert(untouched, `IME key ${key}/${keyCode} was consumed by the palette`);
    assert(await search.isVisible(), "palette closed before composition ended");
  }
  await search.press("Enter");
  await page.getByRole("dialog", { name: "Настройки", exact: true }).waitFor();
  assert.equal(await search.count(), 0);
}

async function testAttachmentLimits(page, composer) {
  const chooser = page.locator('.composer-box input[type="file"]');
  const notice = page.locator(".attachment-notice");
  const chip = name => page.getByRole("button", { name: "Убрать вложение: " + name, exact: true });
  const names = Array.from({ length: 13 }, (_, i) => `file-${i + 1}.txt`);
  const files = values => values.map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from("sample") }));
  const added = () => page.locator(".attachment-chip span").allTextContents();
  const draft = await composer.inputValue();
  await chooser.setInputFiles(files(names.slice(0, 2))); await chip(names[1]).waitFor();
  await chooser.setInputFiles(files(names.slice(2)));
  await notice.getByText(/Не добавлены \(3\)/).waitFor();
  assert.deepEqual(await added(), names.slice(0, 10));
  for (const rejected of names.slice(10)) assert((await notice.innerText()).includes(rejected));
  await chooser.setInputFiles(files([names[12]]));
  await notice.getByText(/Не добавлены \(1\): file-13.txt/).waitFor();
  await chip(names[4]).press("Enter");
  assert(await chip(names[5]).evaluate(el => el === document.activeElement));
  await chooser.setInputFiles(files([names[12]])); await chip(names[12]).waitFor();
  await notice.waitFor({ state: "detached" });
  await chip(names[12]).press("Space");
  assert(await chip(names[9]).evaluate(el => el === document.activeElement));
  const remove = page.getByRole("button", { name: /^Убрать вложение:/ });
  while (await remove.count()) await remove.first().press("Space");
  assert(await composer.evaluate(el => el === document.activeElement), "last attachment did not return focus to draft");
  assert.equal(await composer.inputValue(), draft);
}

// No real servers, credentials, Git writes or model turns. Delay selected
// replies to catch lost input and actions completing in the wrong view.
export async function testUserJourney(page, base) {
  page.setDefaultTimeout(5000);
  const profile = { id: "audit", name: "Учебный проект", mode: "local", projectPath: "/fixture", codexBin: "codex" };
  const thread = id => ({ id, name: id, cwd: "/fixture", createdAt: 10, updatedAt: 10, status: "idle", preview: id, source: "cli" });
  const reads = [];
  const requests = [];
  let archived = false, rejectArchive = true, rejectRestore = true;
  let deliver, onList;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false } } }));
  await page.route("**/api/thread-metadata", r => r.fulfill({ json: { threadMetadataByProfile: { [profile.id]: { A: { title: "Заметки" } } }, threadOrders: {} } }));
  await page.routeWebSocket("**/ws", s => s.onMessage(raw => {
    const q = JSON.parse(raw), emit = v => s.send(JSON.stringify(v));
    deliver = emit;
    requests.push(q);
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") {
      emit({ type: "threads", viewId: q.viewId, result: { data: Boolean(q.archived) === archived && !q.searchTerm ? [thread("A")] : [] } });
      onList?.();
    }
    if (q.type === "archiveThread" || q.type === "unarchiveThread") {
      assert.equal(q.threadId, "A");
      if (q.type === "archiveThread" && rejectArchive) {
        rejectArchive = false;
        emit({ type: "threadDeleted", threadId: q.threadId, archived: false, archiveError: "test refusal" });
      } else if (q.type === "unarchiveThread" && rejectRestore) {
        rejectRestore = false;
        emit({ type: "error", operation: q.type, threadId: q.threadId, message: "Тестовый отказ восстановления" });
      } else {
        archived = q.type === "archiveThread";
        emit({ type: "threadDeleted", threadId: q.threadId, archived, restored: !archived });
      }
    }
    if (q.type === "readThread") {
      reads.push(q.threadId);
      emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
    }
  }));
  await page.addInitScript(() => localStorage.setItem("codex-remote-workspace-state", JSON.stringify({
    version: 1, data: { tasks: [{ id: "task", profileId: "audit", threadId: "Unlisted", title: "Прежняя задача",
      status: "completed", createdAt: 10, updatedAt: 10, unread: true },
      { id: "no-chat", profileId: "offline", path: "/fixture/offline", title: "Задача без истории",
        status: "interrupted", createdAt: 5, updatedAt: 5, unread: true }],
      drafts: { "offline:new": { text: "Черновик второго проекта", updatedAt: 5 } }, openTabs: [], activeChatKey: null }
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
  const projectRow = page.locator(".project-open");
  await projectRow.focus(); await page.keyboard.press("Shift+F10");
  const projectMenu = page.getByRole("menu", { name: "Действия с проектом" });
  await projectMenu.waitFor();
  const focused = loc => loc.evaluate(el => document.activeElement === el);
  assert(await focused(projectMenu.getByRole("menuitem", { name: "Изменить" })));
  await page.keyboard.press("End");
  assert(await focused(projectMenu.getByRole("menuitem", { name: "Удалить" })));
  await page.keyboard.press("Escape");
  assert(await focused(projectRow));
  await page.keyboard.press("Control+k");
  const commandSearch = page.getByPlaceholder("Что сделать?");
  await commandSearch.waitFor();
  assert(await focused(commandSearch), "shortcut loses immediate typing");
  await page.keyboard.insertText("Настройки");
  assert.equal(await commandSearch.inputValue(), "Настройки");
  await page.keyboard.press("ArrowDown");
  assert(await focused(page.locator(".command-item:not(:disabled)").first()));
  await page.keyboard.press("Enter");
  await dialog("Настройки").waitFor();
  await page.keyboard.press("Escape");
  await dialog("Настройки").waitFor({ state: "detached" });
  await byButton("Добавить проект").first().click();
  await dialog("Проект").getByLabel("Где работать").selectOption("local");
  await dialog("Проект").getByPlaceholder("~/Projects/my-project").fill("/fixture");
  await page.route("**/api/profiles", r => r.fulfill({ status: 400, json: { error: "Отказ тестовой формы" } }), { times: 1 });
  await byButton("Сохранить").click();
  const refusal = dialog("Проект").getByRole("alert");
  await refusal.waitFor();
  assert.equal(await refusal.textContent(), "Отказ тестовой формы");
  assert(await refusal.evaluate(el => {
    const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), "save error is hidden behind another layer");
  await page.getByText("Параметры Codex", { exact: true }).click();
  const commands = page.getByLabel(/Быстрые команды проекта/);
  await commands.pressSequentially("git status");
  await commands.press("Enter"); await commands.pressSequentially("npm test");
  assert.equal(await commands.inputValue(), "git status\nnpm test");
  await page.keyboard.press("Escape"); await page.locator("form.profile-modal").waitFor({ state: "detached" });
  await byButton("Подключить «Учебный проект»").click();
  const row = page.locator(".thread-main").filter({ hasText: "Заметки" });
  await row.waitFor();
  const composer = page.locator(".composer textarea");
  await composer.fill("До"); await page.keyboard.press("Control+j");
  await dialog("Центр задач").waitFor();
  await page.keyboard.press("Escape"); await dialog("Центр задач").waitFor({ state: "detached" });
  await page.keyboard.insertText(" после");
  assert.equal(await composer.inputValue(), "До после", "closing Tasks lost the caret");
  const draftText = "Первая строка\n  Отступ и пробелы  ";
  const file = page.locator(".attachment-chip").filter({ hasText: "draft.txt" });
  await composer.fill(draftText);
  await page.locator('.composer-box input[type="file"]').setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("sample") });
  await palette("Шаблоны задач"); await page.keyboard.press("Escape");
  assert.equal(await composer.inputValue(), draftText); assert(await file.isVisible());
  await palette("Шаблоны задач");
  const picker = dialog("Шаблоны задач");
  await picker.getByRole("button", { name: /Проверить проект/ }).press("Enter");
  await picker.waitFor({ state: "detached" });
  assert((await composer.inputValue()).startsWith(draftText + "\n\nПроверь проект:"));
  assert(await focused(composer)); assert(await file.isVisible());
  await composer.fill("/templates\n" + draftText); await composer.press("Enter");
  await picker.waitFor(); await page.keyboard.press("Escape");
  assert.equal(await composer.inputValue(), draftText);
  assert(await file.isVisible()); await file.click();
  await testAttachmentLimits(page, composer);
  assert(!requests.some(r => r.type === "sendMessage"));
  await row.focus(); await page.keyboard.press("Shift+F10");
  const chatMenu = page.getByRole("menu", { name: "Действия с чатом" });
  await chatMenu.waitFor();
  assert(await focused(chatMenu.locator("button:enabled").first()));
  await page.keyboard.press("ArrowDown");
  assert(await focused(chatMenu.locator("button:enabled").nth(1)));
  await page.keyboard.press("Escape");
  assert(await focused(row));
  await search.fill("заметки");
  await page.waitForFunction(() => document.querySelector(".thread-main")?.textContent.includes("Заметки"));
  await row.click(); await page.locator(".chat-title h1", { hasText: "Заметки" }).waitFor();
  const rowAction = async name => {
    await row.click({ button: "right" });
    await chatMenu.getByRole("menuitem", { name, exact: true }).click();
  };
  await rowAction("Архивировать");
  const archiveError = page.getByRole("alert").filter({ hasText: "Не удалось архивировать чат" });
  await archiveError.waitFor();
  assert(await row.isVisible(), "archive failure removed the original chat");
  const otherResult = new Promise(resolve => { onList = resolve; });
  deliver({ type: "threadDeleted", threadId: "B", archived: true });
  await otherResult; onList = undefined;
  assert(await archiveError.isVisible(), "archiving another chat cleared the error");
  await rowAction("Архивировать");
  await archiveError.waitFor({ state: "detached" });
  await row.waitFor({ state: "detached" });
  await byButton("Открыть архив").click();
  await rowAction("Восстановить");
  const restoreError = page.getByRole("alert").filter({ hasText: "Тестовый отказ восстановления" });
  await restoreError.waitFor();
  await rowAction("Восстановить");
  await restoreError.waitFor({ state: "detached" });
  await row.waitFor({ state: "detached" });
  await byButton("Показать активные чаты").click();
  await row.click(); await page.locator(".chat-title h1", { hasText: "Заметки" }).waitFor();
  await composer.fill("Черновик перед переименованием");
  const rename = dialog("Переименовать чат"), title = rename.getByRole("textbox", { name: "Название" });
  const submittedTitles = [];
  let releaseRefusal;
  const refusalGate = new Promise(resolve => { releaseRefusal = resolve; });
  await page.route("**/api/thread-metadata/A", async route => {
    const name = route.request().postDataJSON().title;
    submittedTitles.push(name);
    if (submittedTitles.length === 1) {
      await refusalGate;
      return route.fulfill({ status: 409, json: { error: "Не удалось записать имя" } });
    }
    return route.fulfill({ json: { metadata: { title: name } } });
  });
  const openRename = async () => {
    await row.press("Shift+F10");
    await chatMenu.getByRole("menuitem", { name: "Переименовать" }).press("Enter");
    await title.waitFor();
    assert(await focused(title), "rename dialog does not receive immediate typing");
  };
  await openRename(); await title.fill("Отмена"); await title.press("Escape");
  await rename.waitFor({ state: "detached" });
  assert(await focused(row), "cancel did not return focus to the visible chat");
  await openRename(); assert.equal(await title.inputValue(), "Заметки");
  await title.fill("   "); await title.press("Enter");
  await rename.getByRole("alert").getByText("Название чата не может быть пустым.").waitFor();
  assert.equal(submittedTitles.length, 0);
  const alias = "Имя после повтора";
  await title.fill(alias);
  const pendingRequest = page.waitForRequest(r => r.method() === "PATCH" && r.url().endsWith("/api/thread-metadata/A"));
  await title.press("Enter"); await pendingRequest;
  await rename.getByRole("button", { name: "Сохраняю…" }).waitFor();
  await title.press("Enter"); assert(await row.isVisible());
  assert.equal(await page.locator(".chat-title h1").innerText(), "Заметки");
  releaseRefusal();
  await rename.getByRole("alert").getByText("Не удалось записать имя").waitFor();
  assert.equal(await title.inputValue(), alias); assert(await focused(title));
  assert.deepEqual(submittedTitles, [alias]);
  await title.press("Enter"); await rename.waitFor({ state: "detached" });
  assert.deepEqual(submittedTitles, [alias, alias]);
  await page.locator(".chat-title h1", { hasText: alias }).waitFor();
  assert.equal(await page.locator('.thread-row[data-thread-id="A"]').count(), 0, "old query kept the renamed chat");
  assert(await focused(search), "filtered-out rename target left focus outside the sidebar");
  await page.keyboard.insertText(alias.toUpperCase());
  assert.equal(await search.inputValue(), alias.toUpperCase());
  await page.locator(".thread-main", { hasText: alias }).waitFor();
  assert.equal(await composer.inputValue(), "Черновик перед переименованием");
  await search.fill("не найдено");
  await page.getByText("По этому запросу чаты не найдены.").waitFor();
  await page.keyboard.press("Control+j");
  const tasks = dialog("Центр задач");
  await tasks.waitFor();
  const all = tasks.getByRole("tab", { name: /Все/ });
  await all.focus(); await page.keyboard.press("ArrowRight");
  assert(await focused(tasks.getByRole("tab", { name: /В работе/, selected: true })));
  await tasks.getByRole("tabpanel").getByText("В этом фильтре задач нет").waitFor();
  await page.keyboard.press("End"); assert(await focused(tasks.getByRole("tab", { name: /Готово/, selected: true })));
  await page.keyboard.press("ArrowRight"); assert(await focused(all));
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("Home"); assert(await focused(all));
  const unlinked = tasks.getByRole("button", { name: /Задача без истории/ });
  await unlinked.press("Enter");
  assert((await unlinked.innerText()).includes("Черновик второго проекта"));
  assert.equal(await unlinked.getAttribute("aria-expanded"), "true");
  await tasks.getByRole("button", { name: "Отметить все как прочитанные" }).press("Enter");
  assert(await focused(all), "mark all read removed keyboard focus");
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
  for (const selector of [".project-workbench-select-all span", ".project-workbench-branch-summary span"]) {
    const label = page.locator(selector); await label.waitFor();
    for (const theme of ["light", "dark"]) {
      const shell = page.locator(".app-portal:has(.project-workbench)");
      const previous = await shell.getAttribute("class");
      await shell.evaluate((el, theme) => { el.classList.remove("theme-dark", "theme-light", "theme-system"); el.classList.add("theme-" + theme); }, theme);
      assert((await label.evaluate(paint)).contrast >= 4.5, theme + " low contrast: " + selector);
      await shell.evaluate((el, classes) => el.setAttribute("class", classes), previous);
    }
  }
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
