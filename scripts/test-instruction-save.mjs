import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readFile, rename } from "node:fs/promises";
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

  await page.getByRole("button", { name: "Загрузить актуальную", exact: true }).click();
  await prompt.getByRole("button", { name: "Загрузить заново", exact: true }).click();
  await page.getByText("AGENTS.md загружен заново.", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Другая ревизия");
  const file = path.join(projectPath, "AGENTS.md"), backup = path.join(projectPath, "AGENTS.backup.md");
  await editor.fill("Сохранить черновик после исчезновения файла");
  await rename(file, backup);
  const request = await holdSave(() => save.press("Enter"));
  const missing = await request.fetch();
  assert.equal(missing.status(), 409);
  assert.equal((await missing.json()).currentRevision, "missing");
  await request.fulfill({ response: missing });
  const warning = page.getByRole("alert").filter({ hasText: "AGENTS.md" });
  await warning.waitFor();
  assert.match(await warning.textContent(), /AGENTS\.md больше нет в папке проекта/u, "missing AGENTS.md is reported as an ordinary revision");
  assert.equal(await editor.inputValue(), "Сохранить черновик после исчезновения файла");
  await assert.rejects(readFile(file), { code: "ENOENT" });
  const refreshState = page.getByRole("button", { name: "Перечитать состояние", exact: true });
  await refreshState.press("Enter"); await prompt.waitFor();
  await page.keyboard.press("Escape"); await prompt.waitFor({ state: "detached" });
  assert(await focused(editor));
  assert.equal(await editor.inputValue(), "Сохранить черновик после исчезновения файла");
  await refreshState.press("Enter");
  await prompt.getByRole("button", { name: "Перечитать состояние", exact: true }).click();
  await page.getByText("Файл отсутствует", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "");
  await editor.fill("Явное создание\n");
  const recreate = await holdSave(() => save.press("Enter"));
  assert.equal(recreate.request().postDataJSON().expectedRevision, "missing");
  const created = await recreate.fetch(); assert(created.ok()); await recreate.fulfill({ response: created });
  await page.getByText(/AGENTS\.md сохранён/).waitFor();
  assert.equal(await readFile(file, "utf8"), "Явное создание\n");
  assert.equal(await readFile(backup, "utf8"), "Другая ревизия");
}

export async function testInstructionTabResume(page, base, dataDir, capture) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "instruction-tab-"));
  const response = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Вкладки QA", projectPath } });
  assert(response.ok());
  const { profile } = await response.json();
  const content = Array.from({ length: 55 }, (_, i) => `line-${String(i + 1).padStart(2, "0")} QA instruction fixture`).join("\n");
  const setup = await page.request.put(base + "/api/project/instructions", {
    data: { profileId: profile.id, content, expectedRevision: "missing" },
  });
  assert(setup.ok());
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    animations: false, theme: "dark", autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.route("**/api/project/git/**", r => r.fulfill({ status: 503, json: { error: "Git отключён на стенде" } }));
  await page.route("**/api/project/runtime", r => r.fulfill({ status: 503, json: { error: "Процессы отключены на стенде" } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
  }));
  let writes = 0;
  await page.route("**/api/project/instructions", r => {
    if (r.request().method() !== "PUT") return r.continue();
    writes++;
    return r.fulfill({ status: 500, json: { error: "Неожиданное сохранение" } });
  });
  await page.goto(base);
  await page.locator(".project-open").click();
  await page.keyboard.press("Control+Shift+g");
  const git = page.getByRole("tab", { name: "Git", exact: true });
  const runtime = page.getByRole("tab", { name: "Сервер", exact: true });
  const instructions = page.getByRole("tab", { name: /Инструкции/ });
  const editor = page.getByLabel("Содержимое AGENTS.md");
  const dirty = page.getByText("Не сохранено", { exact: true });
  const view = () => editor.evaluate(el => ({ start: el.selectionStart, end: el.selectionEnd,
    direction: el.selectionDirection, top: el.scrollTop, focused: el === document.activeElement }));
  const draft = content + " ZYX";
  async function selectMarker() {
    await editor.fill(draft);
    await editor.press("End");
    for (let i = 0; i < 3; i++) await editor.press("Shift+ArrowLeft");
    const state = await view();
    assert.equal(state.start, draft.length - 3);
    assert.equal(state.end, draft.length);
    assert(state.top > 0);
    return state;
  }
  await instructions.click();
  await editor.waitFor();
  assert.equal(await editor.inputValue(), content);
  const before = await selectMarker();
  const issues = [];

  await git.click();
  await instructions.click();
  await dirty.waitFor();
  assert.equal(await editor.inputValue(), draft);
  await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
  const after = await view();
  assert(after.focused, "Tab did not enter the Instructions editor");
  if (after.start !== before.start || after.end !== before.end || after.direction !== before.direction) {
    issues.push(`Tab switch lost selection (${before.start}–${before.end} → ${after.start}–${after.end})`);
  }
  if (Math.abs(after.top - before.top) > 2) issues.push(`Tab switch lost editor scroll (${before.top} → ${after.top})`);
  await page.keyboard.type("q");
  if (await editor.inputValue() !== content + " q") issues.push("Typing did not replace the selected marker");
  if (capture) await capture(page, issues.length ? "s244-instructions-before" : "s244-instructions-fixed");

  const retry = await selectMarker();
  await runtime.click();
  await page.keyboard.press("Escape");
  const confirmation = page.getByRole("alertdialog");
  await confirmation.getByRole("button", { name: "Продолжить редактирование" }).press("Enter");
  await confirmation.waitFor({ state: "detached" });
  await dirty.waitFor();
  const restored = await view();
  if (!restored.focused || restored.start !== retry.start || restored.end !== retry.end || Math.abs(restored.top - retry.top) > 2) {
    issues.push("Continue editing from another tab lost the selection or scroll position");
  }
  assert.equal(writes, 0);
  assert.equal(await readFile(path.join(projectPath, "AGENTS.md"), "utf8"), content);
  assert.deepEqual(issues, []);
}

export async function testInstructionHeading(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "instructions-ui", name: "Инструкции QA", mode: "local", projectPath: "/fixture/instructions" };
  const content = "# QA\n\nSynthetic editor fixture.", shortRevision = "965a0a4cfefd";
  const revision = "sha256:" + shortRevision.repeat(5) + "0000";
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    animations: false, theme: "dark", autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.route("**/api/project/git/**", r => r.fulfill({ status: 503, json: { error: "Git отключён на стенде" } }));
  let writes = 0;
  await page.route("**/api/project/instructions", r => {
    if (r.request().method() === "PUT") writes++;
    return r.fulfill({ json: { file: { path: "AGENTS.md", exists: true, content, size: Buffer.byteLength(content), revision } } });
  });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
  }));
  await page.setViewportSize({ width: 860, height: 620 });
  await page.goto(base);
  await page.locator(".project-open").click();
  await page.keyboard.press("Control+Shift+g");
  await page.getByRole("tab", { name: /Инструкции/ }).click();
  const panel = page.getByRole("tabpanel", { name: /Инструкции/ }), heading = panel.locator(".project-workbench-toolbar");
  const editor = panel.getByLabel("Содержимое AGENTS.md");
  await editor.waitFor();
  const issues = [];
  for (const scale of [100, 200]) {
    await page.setViewportSize({ width: 860 * 100 / scale, height: 620 * 100 / scale });
    assert.equal(await heading.getByText(`Файл проекта · ${shortRevision}`, { exact: true }).count(), 1);
    const geometry = await heading.evaluate(el => {
      const title = el.querySelector(".project-workbench-section-title");
      const icon = title.querySelector("svg").getBoundingClientRect();
      const name = title.querySelector("strong").getBoundingClientRect();
      const detail = title.querySelector("span").getBoundingClientRect();
      const refresh = el.querySelector("button").getBoundingClientRect();
      const body = el.closest(".project-workbench-body");
      return {
        iconBeside: name.left >= icon.right + 4 && icon.bottom > name.top && icon.top < detail.bottom,
        detailBelow: detail.top >= name.bottom - 0.5,
        buttonClear: refresh.left >= detail.right && refresh.right <= el.getBoundingClientRect().right + 1,
        noHorizontalScroll: body.scrollWidth <= body.clientWidth + 1,
      };
    });
    const fits = Object.values(geometry).every(Boolean);
    if (!fits) issues.push(`${scale}%: ${JSON.stringify(geometry)}`);
    if (capture) await capture(heading, `s248-instructions-heading-${scale}-${fits ? "fixed" : "before"}`);
  }
  await editor.fill(content + "\nТест без сохранения");
  await panel.getByText("Не сохранено", { exact: true }).waitFor();
  await panel.getByText(/\d+ Б \/ 128 КБ/).waitFor();
  for (const name of ["Отменить изменения", "Сохранить"]) {
    await page.keyboard.press("Tab");
    const button = panel.getByRole("button", { name, exact: true });
    assert(await button.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el === document.activeElement && el.matches(":focus-visible") &&
        el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }), `${name} is not reachable with visible keyboard focus`);
  }
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Закрыть", exact: true }).click();
  await editor.waitFor({ state: "detached" });
  assert.equal(writes, 0);
  assert.deepEqual(issues, []);
}
