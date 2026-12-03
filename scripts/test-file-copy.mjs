import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testFileCopy(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "copy-files-"));
  const prefixText = "abc\n".repeat(29999) + "end"; // 119999 source bytes.
  const contents = { "a/same.txt": "  первый\r\n", "b/same.txt": "второй\n", "empty.txt": "", "lines.txt": "\n\n\n",
    "binary.bin": Buffer.from([0, 5, 0, 4]), "large.txt": prefixText + "🙂tail" };
  await mkdir(path.join(projectPath, "a")); await mkdir(path.join(projectPath, "b"));
  for (const [file, data] of Object.entries(contents)) await writeFile(path.join(projectPath, file), data);
  const response = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Файлы QA", projectPath } });
  assert(response.ok()); const { profile } = await response.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", () => {});
  const errors = []; let reads = 0;
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => { if (new URL(r.url()).pathname === "/api/project/file") reads++; });
  await page.addInitScript(() => {
    window.copyMode = "deny"; window.attempts = 0; window.bufferValue = "до копирования";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async text => {
        window.attempts++;
        if (window.copyMode === "hold") await new Promise(resolve => { window.releaseCopy = resolve; });
        if (window.copyMode === "deny") throw new DOMException("Test refusal", "NotAllowedError");
        window.bufferValue = text;
      }
    } });
  });
  const value = () => page.evaluate(() => window.bufferValue);
  const panel = page.locator(".file-preview-panel"), header = panel.locator(".file-preview-head");
  const btn = name => header.getByRole("button", { name, exact: true });
  const status = header.getByRole("status");
  async function select(file) {
    await page.locator(".file-tree-row").filter({ has: page.getByText(file, { exact: true }) }).click();
    await header.getByText(file, { exact: true }).waitFor();
  }
  const pathButton = btn("Скопировать относительный путь"), textButton = btn("Скопировать текст файла");
  await page.goto(base); await page.locator(".project-open").waitFor();
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.locator(".command-item").filter({ hasText: "Файлы проекта" }).click();
  const search = page.getByPlaceholder("Поиск файлов"); await search.fill("same"); await search.press("Enter");
  await select("a/same.txt");
  for (const [action, retryLabel, result, confirmed] of [
    [pathButton, "Повторить копирование пути", "a/same.txt", "Путь скопирован"],
    [textButton, "Повторить копирование текста", contents["a/same.txt"], "Текст скопирован"]
  ]) {
    await page.evaluate(() => { window.copyMode = "deny"; }); const before = await value();
    await action.press("Enter"); await status.getByText("Буфер недоступен").waitFor();
    const retry = btn(retryLabel); assert(await retry.evaluate(el => el === document.activeElement)); assert.equal(await value(), before);
    await page.evaluate(() => { window.copyMode = "hold"; }); await retry.press("Enter");
    await status.getByText("Копирую…").waitFor(); const attempts = await page.evaluate(() => window.attempts);
    await pathButton.press("Enter"); await textButton.press("Enter"); assert.equal(await page.evaluate(() => window.attempts), attempts);
    await page.evaluate(() => { window.copyMode = "allow"; window.releaseCopy(); }); await status.getByText(confirmed).waitFor();
    assert.equal(await value(), result);
  }
  // An old refusal must not claim a newly opened, identically named file failed.
  await page.evaluate(() => { window.copyMode = "hold"; }); await pathButton.click(); await status.getByText("Копирую…").waitFor();
  await select("b/same.txt"); await page.evaluate(() => { window.copyMode = "deny"; window.releaseCopy(); });
  assert.equal(await status.count(), 0);
  await page.evaluate(() => { window.copyMode = "allow"; }); await pathButton.click(); await status.getByText("Путь скопирован").waitFor();
  assert.equal(await value(), "b/same.txt"); await textButton.click(); await status.getByText("Текст скопирован").waitFor();
  assert.equal(await value(), contents["b/same.txt"]);
  await search.fill(""); await select("empty.txt"); await textButton.click(); await status.getByText("Текст скопирован").waitFor();
  assert.equal(await value(), "");
  await select("lines.txt"); await textButton.click(); await status.getByText("Текст скопирован").waitFor();
  assert.equal(await value(), "\n\n\n");
  await select("binary.bin"); assert(await textButton.isDisabled()); await pathButton.press("Enter");
  await status.getByText("Путь скопирован").waitFor(); assert.equal(await value(), "binary.bin");
  await select("large.txt"); const prefix = btn("Скопировать только начало файла");
  assert.equal(await prefix.textContent(), "Копировать начало"); assert.equal(await textButton.count(), 0);
  await prefix.press("Enter"); await status.getByText("Скопировано только начало файла").waitFor();
  assert.equal(await value(), prefixText);
  assert(await header.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.equal(reads, 6); assert.deepEqual(errors, []);
}
