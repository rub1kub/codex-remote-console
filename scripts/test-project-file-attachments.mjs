import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testProjectFileAttachments(page, base, dataDir, capture) {
  page.setDefaultTimeout(4500);
  const projectPath = await mkdtemp(path.join(dataDir, "attach-project-files-"));
  const paths = ["a/заметка.md", "b/заметка.md"];
  for (const [index, file] of paths.entries()) {
    await mkdir(path.join(projectPath, path.dirname(file)));
    await writeFile(path.join(projectPath, file), `Временная заметка ${index + 1}\n`);
  }
  const response = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Вложения QA", projectPath } });
  assert(response.ok()); const { profile } = await response.json();
  const threads = ["A", "B"].map(id => ({ id, name: `Чат ${id}`, source: "cli", cwd: projectPath, turns: [],
    status: "idle", createdAt: 1, updatedAt: 1 }));
  const sent = [];
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    sent.push(request.type);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: threads } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId,
      result: { thread: threads.find(thread => thread.id === request.threadId) } });
  }));

  const dialog = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  const preview = dialog.locator(".file-preview-panel");
  const header = preview.locator(".file-preview-head");
  const attach = header.getByRole("button", { name: "Вложить", exact: true });
  const attached = header.getByRole("button", { name: "Вложено", exact: true });
  const chip = file => page.getByRole("button", { name: `Убрать вложение: ${file}`, exact: true });
  const chips = page.locator(".attachment-chip.mention");
  const labels = () => chips.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")));
  const composer = page.locator(".composer textarea");
  const draft = "Проверить обе заметки";

  async function selectChat(id) {
    await page.locator(".thread-main").filter({ hasText: `Чат ${id}` }).click();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  }
  async function openFiles() {
    await page.getByRole("button", { name: "Команды", exact: true }).click();
    await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
    await page.locator(".command-item").filter({ hasText: "Файлы проекта" }).click();
    const search = dialog.getByPlaceholder("Поиск файлов");
    await search.fill("заметка"); await search.press("Enter");
  }
  async function selectFile(file) {
    await dialog.locator(".file-tree-row").filter({ has: page.getByText(file, { exact: true }) }).click();
    await header.getByText(file, { exact: true }).waitFor();
  }
  async function closeFiles() {
    await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  }

  await page.goto(base);
  await page.getByRole("button", { name: "Подключить «Вложения QA»", exact: true }).click();
  await selectChat("A"); await composer.fill(draft);
  await openFiles(); await selectFile(paths[0]);
  await attach.click();
  const firstResult = { visible: await attached.isVisible(),
    focused: await header.evaluate(el => el.contains(document.activeElement) && document.activeElement.textContent === "Вложено") };
  await page.keyboard.press("Enter");
  if (firstResult.visible) {
    assert(await attached.isDisabled());
    await preview.getByRole("status").getByText("Файл уже в черновике.", { exact: true }).waitFor({ state: "attached" });
    await capture?.(header, "s153-project-file-attached");
  }
  await selectFile(paths[1]);
  await attach.press("Enter"); await closeFiles();
  const expected = paths.map(file => `Убрать вложение: ${file}`);
  assert.deepEqual(await labels(), expected, "Repeating the same reference added a duplicate or merged different folders");
  assert.deepEqual(firstResult, { visible: true, focused: true }, "The file panel did not confirm the action in place");
  assert.equal(await composer.inputValue(), draft);

  await composer.fill(draft + " @заметка");
  await page.locator(".mention-suggest").getByRole("button", { name: paths[0], exact: true }).click();
  assert.deepEqual(await labels(), expected, "@ search added a duplicate of the panel reference");
  assert.equal(await composer.inputValue(), draft + " ");
  await chip(paths[0]).click();
  await openFiles(); await selectFile(paths[0]);
  assert(await attach.isEnabled(), "Removing the reference should allow adding it again");
  await attach.click(); await closeFiles();
  assert.deepEqual(await labels(), [...expected].reverse());

  await selectChat("B"); assert.equal(await chips.count(), 0);
  await openFiles(); await selectFile(paths[0]);
  assert(await attach.isEnabled(), "A different draft was incorrectly treated as already attached");
  await attach.click(); await closeFiles();
  assert.deepEqual(await labels(), [expected[0]]);
  await selectChat("A");
  assert.deepEqual(await labels(), [...expected].reverse());
  assert.equal(await composer.inputValue(), draft + " ");
  assert(!sent.includes("sendMessage"));
}
