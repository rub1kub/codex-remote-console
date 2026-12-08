import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function testMcpElicitation(page, base, dataDir, capture) {
  if (process.platform === "win32") return; // Local fixture uses a POSIX shebang.
  page.setDefaultTimeout(4500);
  const projectPath = await mkdtemp(path.join(dataDir, "mcp-elicitation-"));
  const codexBin = path.join(projectPath, "fixture-cli");
  await writeFile(codexBin, `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) { console.log("codex-cli 0.145.0"); return; }
const emit = message => console.log(JSON.stringify(message));
fs.watch(".", { persistent: false }, (_event, file) => {
  if (file !== "qa-request.json" || !fs.existsSync(file)) return;
  const message = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.unlinkSync(file);
  emit(message);
});
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const message = JSON.parse(line);
  const { id, method } = message;
  if (id == null) return;
  if (!method) { fs.appendFileSync("qa-responses.jsonl", line + "\\n"); return; }
  if (method === "turn/start") fs.appendFileSync("qa-turns.jsonl", line + "\\n");
  emit({ id, result: method.endsWith("/list") ? { data: [] } : {} });
});
`, { mode: 0o755 });
  const response = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Запросы MCP QA", projectPath, codexBin } });
  assert.equal(response.status(), 201);
  const { profile } = await response.json();
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, theme: "dark", autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false,
  } } }));
  const contents = name => readFile(path.join(projectPath, name), "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const responses = async () => (await contents("qa-responses.jsonl")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  async function waitForResponses(count) {
    for (let i = 0; i < 80; i++) {
      const entries = await responses();
      if (entries.length >= count) return entries;
      await delay(25);
    }
    throw new Error(`Synthetic CLI did not receive ${count} elicitation responses`);
  }
  const question = "Как назвать тестовый отчёт?", serverName = "qa-reporting";
  const requiredText = { type: "string", title: "Название отчёта", description: "Введите имя будущего отчёта.", minLength: 3 };
  async function ask(id, requestedSchema, options = {}) {
    const staged = path.join(projectPath, "qa-request.next");
    await writeFile(staged, JSON.stringify({ id, method: "mcpServer/elicitation/request", params: {
      threadId: "fixture-chat", serverName, message: question, mode: "form", requestedSchema, ...options,
    } }));
    await rename(staged, path.join(projectPath, "qa-request.json"));
  }
  const dialog = page.getByRole("dialog", { name: /^(Запрос подтверждения|Запрос данных MCP)$/ });
  const action = name => dialog.getByRole("button", { name, exact: true });
  const editor = page.locator(".composer textarea"), draft = "Черновик без отправки";
  await page.goto(base);
  await page.getByRole("button", { name: `${profile.name}. Не подключено`, exact: true }).press("Enter");
  await page.getByRole("button", { name: `${profile.name}. Подключено`, exact: true }).waitFor();
  await editor.fill(draft);
  const simple = { type: "object", required: ["title"], properties: { title: requiredText } };
  await ask("mcp-form-decline", simple);
  await dialog.waitFor();
  const textBox = dialog.getByRole("textbox", { name: "Название отчёта", exact: true });
  if (!await textBox.count()) await capture?.(page, "s252-01-mcp-form-before");
  assert.equal(await dialog.getByText(serverName, { exact: true }).count(), 1, "MCP source server was not shown");
  assert.equal(await dialog.getByText(question, { exact: true }).count(), 1);
  assert.equal(await textBox.getAttribute("required"), "");
  const submit = action("Отправить ответ");
  assert(await submit.isDisabled());
  assert.equal(await action("Разрешить на сессию").count(), 0);
  assert.equal(await action("Разрешить").count(), 0);
  await capture?.(page, "s252-02-mcp-form-empty");
  await dialog.getByRole("button", { name: "Отклонить запрос", exact: true }).focus();
  await page.keyboard.press("Tab");
  assert(await textBox.evaluate(element => element === document.activeElement));
  await textBox.fill("QA");
  assert(await submit.isDisabled());
  await textBox.fill("Ввод не должен перейти в следующий запрос");
  await page.keyboard.press("Escape"); await page.keyboard.press("Enter");
  assert.equal((await responses()).length, 0);
  assert(await dialog.isVisible());
  await action("Отклонить").press("Enter"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await waitForResponses(1), [{ id: "mcp-form-decline", result: { action: "decline", content: null } }]);
  assert(await editor.evaluate(element => element === document.activeElement));

  await page.setViewportSize({ width: 430, height: 310 }); // 860×620 at 200% zoom.
  await ask(52, { type: "object", required: ["title", "channels"], properties: {
    title: requiredText,
    copies: { type: "integer", title: "Число копий", minimum: 1, maximum: 3, default: 2 },
    preview: { type: "boolean", title: "Добавить предпросмотр", default: false },
    format: { type: "string", title: "Формат", oneOf: [{ const: "md", title: "Markdown" }, { const: "txt", title: "Текст" }] },
    channels: { type: "array", title: "Разделы", minItems: 1, maxItems: 1, items: { type: "string", enum: ["summary", "details"] } },
    notes: { type: "string", title: "Примечание" },
  } });
  await textBox.waitFor();
  assert.equal(await textBox.inputValue(), "");
  await textBox.fill("Тестовый отчёт");
  const copies = dialog.getByRole("spinbutton", { name: "Число копий", exact: true });
  assert.equal(await copies.inputValue(), "2");
  await dialog.getByRole("combobox", { name: "Формат", exact: true }).selectOption({ label: "Текст" });
  await dialog.getByRole("checkbox", { name: "summary", exact: true }).check();
  assert(await submit.isEnabled());
  await dialog.getByRole("checkbox", { name: "details", exact: true }).check();
  assert(await submit.isDisabled());
  await dialog.getByRole("checkbox", { name: "details", exact: true }).uncheck();
  await copies.fill("1.5"); assert(await submit.isDisabled());
  await copies.fill("3"); assert(await submit.isEnabled());
  assert(await dialog.locator(".approval-modal").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await capture?.(page, "s252-03-mcp-form-zoom");
  await submit.press("Enter"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await waitForResponses(2))[1], { id: 52, result: {
    action: "accept", content: { title: "Тестовый отчёт", copies: 3, preview: false, format: "txt", channels: ["summary"] },
  } });

  await ask("52", { type: "object", properties: { nested: { type: "object", properties: {} } } });
  await dialog.getByText("Эта форма MCP не поддерживается.", { exact: true }).waitFor();
  assert.equal(await submit.count(), 0);
  await action("Отменить запрос").press("Enter"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await waitForResponses(3))[2], { id: "52", result: { action: "cancel", content: null } });
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await contents("qa-turns.jsonl"), "");
}
