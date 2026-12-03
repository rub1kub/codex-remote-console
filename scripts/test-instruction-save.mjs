import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readFile } from "node:fs/promises";
import path from "node:path";

export async function testInstructionSave(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "instructions-"));
  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Инструкции QA", projectPath } });
  assert(res.ok()); const { profile } = await res.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/project/git/**", r => r.fulfill({ status: 503, json: { error: "Git отключён на стенде" } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw);
    if (q.type === "connect") socket.send(JSON.stringify({ type: "connection", status: "connected", profile }));
    if (q.type === "listThreads") socket.send(JSON.stringify({ type: "threads", viewId: q.viewId, result: { data: [] } }));
  }));
  const events = new EventEmitter();
  await page.route("**/api/project/instructions", r => {
    if (r.request().method() === "PUT") { events.emit("save", r); return; }
    return r.continue();
  });
  async function holdSave(action) {
    const [route] = await Promise.all([
      once(events, "save", { signal: AbortSignal.timeout(6000) }).then(([r]) => r), action()
    ]);
    return route;
  }
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const editor = page.getByLabel("Содержимое AGENTS.md");
  const save = page.getByRole("button", { name: "Сохранить", exact: true });
  const instructions = page.getByRole("tab", { name: /Инструкции/ });
  await page.goto(base); await page.locator(".project-open").click();
  await page.keyboard.press("Control+Shift+g"); await instructions.click();
  await editor.fill("АБ"); await editor.press("Home"); await editor.press("ArrowRight");
  const prompt = page.getByRole("alertdialog"), resume = prompt.getByRole("button", { name: "Продолжить редактирование" });
  const reload = page.getByRole("button", { name: "Загрузить AGENTS.md заново" });
  let inserted = "";
  for (const [action, letter] of [["close", "x"], ["reload", "y"]]) {
    if (action === "close") await editor.press("Escape"); else await reload.click();
    await prompt.waitFor(); assert(await focused(resume));
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    assert(await focused(resume), "Tab escaped the confirmation");
    await page.keyboard.press(action === "close" ? "Escape" : "Enter");
    await prompt.waitFor({ state: "detached" });
    assert(await focused(editor), `cancel ${action}: typing lost its target`);
    inserted += letter; await page.keyboard.type(letter);
    assert.equal(await editor.inputValue(), "А" + inserted + "Б");
    await page.keyboard.press("Tab");
    assert(await editor.evaluate(el => el.closest('[role="dialog"]').contains(document.activeElement)));
    await editor.focus();
  }
  await assert.rejects(readFile(path.join(projectPath, "AGENTS.md")), { code: "ENOENT" });
  await editor.fill("Первый текст"); await editor.press("End");
  const denied = await holdSave(() => editor.press("Control+s"));
  assert(await focused(editor)); assert(!(await editor.isEditable()));
  await page.keyboard.type("X"); assert.equal(await editor.inputValue(), "Первый текст");
  await denied.fulfill({ status: 403, json: { error: "Тестовый отказ" } });
  await page.getByRole("alert").filter({ hasText: "Тестовый отказ" }).waitFor();
  await page.keyboard.type("!"); assert.equal(await editor.inputValue(), "Первый текст!");
  const success = await holdSave(() => save.click());
  assert(await focused(editor));
  const saved = await success.fetch(); assert(saved.ok()); await success.fulfill({ response: saved });
  await page.getByText(/AGENTS\.md сохранён/).waitFor();
  await page.keyboard.type("?"); assert.equal(await editor.inputValue(), "Первый текст!?");
  assert.equal(await readFile(path.join(projectPath, "AGENTS.md"), "utf8"), "Первый текст!");

  // Real conflict in the disposable project. A late reply must not steal
  // focus back from a tab the user selected after starting the save.
  const revision = (await saved.json()).file.revision;
  const external = await page.request.put(base + "/api/project/instructions", {
    data: { profileId: profile.id, content: "Другая ревизия", expectedRevision: revision }
  });
  assert(external.ok());
  const stale = await holdSave(() => editor.dispatchEvent("keydown", {
    key: "ы", code: "KeyS", ctrlKey: true, bubbles: true, cancelable: true
  }));
  const git = page.getByRole("tab", { name: "Git", exact: true }); await git.click();
  const conflict = await stale.fetch(); assert.equal(conflict.status(), 409);
  await stale.fulfill({ response: conflict });
  assert(await focused(git)); await instructions.click();
  await page.getByText(/Текущая ревизия на сервере/).waitFor();
  assert.equal(await editor.inputValue(), "Первый текст!?");
  assert.equal(await readFile(path.join(projectPath, "AGENTS.md"), "utf8"), "Другая ревизия");
}
