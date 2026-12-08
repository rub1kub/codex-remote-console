import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// Use the real listing and read endpoints; only the project's temporary files change.
export async function testFileNavigation(page, base, dataDir) {
  const projectPath = await mkdtemp(path.join(dataDir, "file-navigation-"));
  const parent = path.join(projectPath, "parent"), oldDir = path.join(parent, "old");
  await mkdir(oldDir, { recursive: true });
  await writeFile(path.join(oldDir, "note.txt"), "Содержимое после переименования");
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Дерево", projectPath } });
  assert(saved.ok());
  const { profile } = await saved.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", () => {});
  await page.goto(base);
  await page.locator(".project-open").waitFor();
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.locator(".command-item").filter({ hasText: "Файлы проекта" }).click();
  const panel = page.getByRole("dialog", { name: "Файлы проекта" });
  const row = name => panel.locator(".file-tree-row").getByText(name, { exact: true });
  await row("parent").click();
  await row("old").waitFor();
  await rename(oldDir, path.join(parent, "renamed"));
  await row("old").click();
  await panel.locator(".folder-error").waitFor();
  assert.equal(await panel.locator(".file-breadcrumbs button").last().innerText(), "parent");
  const response = page.waitForResponse(r => r.url().endsWith("/api/project/tree"));
  await panel.getByRole("button", { name: "Обновить папку" }).click();
  const listing = await response;
  assert.equal(listing.request().postDataJSON().path, "parent", "Refresh targeted the failed child, not the displayed folder");
  assert(listing.ok());
  await row("renamed").click();
  await row("note.txt").click();
  await panel.locator(".file-preview-content").filter({ hasText: "Содержимое после переименования" }).waitFor();
  assert.equal(await panel.locator(".folder-error").count(), 0);
}

export async function testFileSearchFocus(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "file-search-focus-"));
  await writeFile(path.join(projectPath, "first-file.txt"), "first-needle\n");
  await writeFile(path.join(projectPath, "next-file.txt"), "next-needle\n");
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Фокус поиска QA", projectPath } });
  assert.equal(saved.status(), 201); const { profile } = await saved.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const sends = [], searches = [];
  page.on("request", r => {
    const url = new URL(r.url()).pathname;
    if (["/api/project/files", "/api/project/search-content"].includes(url)) searches.push(r.postDataJSON().query);
  });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    if (q.type === "sendMessage") sends.push(q);
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea"), draft = "Черновик вне поиска";
  await editor.fill(draft);
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByRole("dialog", { name: "Команды", exact: true }).getByRole("button", { name: /Файлы проекта/ }).click();
  const panel = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  const modes = panel.locator(".file-search-mode");
  const names = panel.getByPlaceholder("Поиск файлов", { exact: true });
  const contents = panel.getByPlaceholder("Поиск по содержимому (как grep)", { exact: true });
  const active = locator => locator.evaluate(el => el === document.activeElement);
  const issues = [];

  await names.fill("first-file"); await names.press("Enter");
  await panel.getByText("first-file.txt", { exact: true }).waitFor();
  await modes.getByRole("button", { name: "Содержимое", exact: true }).press("Enter");
  await contents.fill("first-needle"); await contents.press("Enter");
  await panel.locator(".content-match-row").getByText("first-needle", { exact: true }).waitFor();

  async function clearAndType(field, label, key, query) {
    const clear = panel.getByRole("button", { name: label, exact: true });
    await field.focus(); await page.keyboard.press("Tab");
    assert(await active(clear), "Tab did not reach the clear button");
    await page.keyboard.press(key);
    assert.equal(await field.inputValue(), "");
    if (!await active(field)) issues.push(`${label}: focus on ${await page.evaluate(() => document.activeElement?.tagName)}`);
    await page.keyboard.type(query);
    if (await field.inputValue() !== query) {
      issues.push(`${label}: keystrokes did not reach the search field`);
      await field.fill(query);
    }
    await page.keyboard.press("Enter");
  }

  await clearAndType(contents, "Очистить поиск по содержимому", "Enter", "next-needle");
  await panel.locator(".content-match-row").getByText("next-needle", { exact: true }).waitFor();
  await modes.getByRole("button", { name: "Файлы", exact: true }).press("Enter");
  assert.equal(await names.inputValue(), "first-file");
  await clearAndType(names, "Очистить поиск файлов", "Space", "next-file");
  await panel.getByText("next-file.txt", { exact: true }).waitFor();
  await modes.getByRole("button", { name: "Содержимое", exact: true }).press("Enter");
  assert.equal(await contents.inputValue(), "next-needle");
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sends, []);
  assert.deepEqual(searches, ["first-file", "first-needle", "next-needle", "next-file"]);
  assert.deepEqual(issues, []);
}
