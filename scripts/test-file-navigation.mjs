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
