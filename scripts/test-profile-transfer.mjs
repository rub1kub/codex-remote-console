import assert from "node:assert/strict";

// Called only by test-ui's temporary loopback backend. The WebSocket is fake:
// importing a synthetic profile must never connect to its project directory.
export async function testProfileTransfer(page, url, capture) {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const project = name => ({ name, mode: "local", projectPath: "/fixture/" + name });
  const original = await page.request.post(url + "/api/profiles", { data: project("TransferAlpha") });
  assert.equal(original.status(), 201);
  const { profile } = await original.json();
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  let emit, writes = 0, releaseFailure, releaseSuccess;
  const failureGate = new Promise(resolve => { releaseFailure = resolve; });
  const successGate = new Promise(resolve => { releaseSuccess = resolve; });
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    });
  });
  await page.route("**/api/profiles/import", async route => {
    if (++writes === 1) {
      await failureGate;
      return route.fulfill({ status: 403, json: { error: "Тестовый отказ импорта" } });
    }
    if (writes === 2) await successGate;
    return route.continue();
  });
  await page.goto(url);
  await page.locator(".project-open").filter({ hasText: profile.name }).click();
  const connected = page.getByRole("button", { name: profile.name + ". Подключено" });
  await connected.waitFor();
  const draft = page.locator(".composer textarea");
  await draft.fill("Неотправленная задача");
  await draft.press("Home");
  emit({ type: "error", operation: "unarchiveThread", threadId: "fixture", message: "Другая ошибка чата" });
  const unrelated = page.locator(".chat-errors").getByRole("alert").filter({ hasText: "Другая ошибка чата" });
  await unrelated.waitFor();
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Настройки" });
  await settings.getByRole("button", { name: "Сервер", exact: true }).click();
  // Effective CSS viewport of an 860×620 Electron window at 150%.
  await page.setViewportSize({ width: 574, height: 414 });
  const card = settings.locator(".profile-transfer-card");
  const importButton = card.getByRole("button", { name: "Импорт", exact: true });
  const exportButton = card.getByRole("button", { name: "Экспорт", exact: true });
  const focusState = locator => locator.evaluate(button => {
    const region = button.closest(".settings-body"), outer = region.getBoundingClientRect();
    const bounds = button.getBoundingClientRect(), start = outer.top + region.clientTop;
    return {
      active: document.activeElement?.textContent?.trim().slice(0, 100),
      visible: document.activeElement === button && button.matches(":focus-visible"),
      fits: bounds.top >= start - 1 && bounds.bottom <= start + region.clientHeight + 1,
    };
  });
  let chooserCount = 0, rendererExports = 0;
  page.on("filechooser", () => { chooserCount++; });
  page.on("request", request => { if (request.url().endsWith("/api/profiles/export")) rendererExports++; });
  async function importFromKeyboard(text) {
    const next = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await next).setFiles({ name: "projects.json", mimeType: "application/json", buffer: Buffer.from(text) });
  }
  const send = text => card.locator("input").setInputFiles({ name: "projects.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await importButton.scrollIntoViewIfNeeded();
  const fixture = JSON.stringify({ schemaVersion: 1, profiles: [project("TransferBeta")] });
  await exportButton.focus();
  await page.keyboard.press("Tab");
  assert((await focusState(importButton)).visible);
  await importFromKeyboard(fixture);
  await card.getByRole("status").getByText(/Импортирую/).waitFor();
  const pending = await focusState(importButton);
  await capture?.(settings, `s225-import-pending-${pending.visible && pending.fits ? "fixed" : "before"}`);
  assert(pending.visible, `Import lost its keyboard focus while waiting: ${JSON.stringify(pending)}`);
  assert(pending.fits, `Import is focused but clipped while waiting: ${JSON.stringify(pending)}`);
  assert(await importButton.isDisabled());
  await page.keyboard.press("Enter");
  assert.equal(chooserCount, 1, "Enter during import must not reopen file selection");
  releaseFailure();
  const error = card.getByRole("alert").filter({ hasText: "Тестовый отказ импорта" });
  await error.waitFor();
  assert((await focusState(importButton)).visible, "Import must stay focused after a refusal");
  await error.scrollIntoViewIfNeeded();
  assert(await error.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }));
  await importFromKeyboard(fixture);
  await card.getByRole("status").getByText(/Импортирую/).waitFor();
  await page.keyboard.press("Shift+Tab");
  assert((await focusState(exportButton)).visible, "Settings keyboard order must still pass through the transfer card");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert((await focusState(importButton)).visible);
  releaseSuccess();
  await card.getByRole("status").getByText("Импортировано проектов: 1; пропущено: 0.").waitFor();
  const settled = await focusState(importButton);
  await capture?.(settings, "s225-import-result-fixed");
  assert(settled.visible && settled.fits, `Import focus is not visible after success: ${JSON.stringify(settled)}`);
  assert.equal(chooserCount, 2);
  assert.equal(rendererExports, 0, "Enter on Export during import must not start another transfer");
  assert.equal(await card.getByRole("alert").count(), 0);
  await send("{broken}");
  await card.getByRole("alert").getByText(/Некорректный JSON/).waitFor();
  assert.equal(writes, 2);
  await send(fixture);
  await card.getByRole("status").getByText("Импортировано проектов: 0; пропущено: 1.").waitFor();
  assert.equal(writes, 3);
  const ssh = { mode: "ssh", name: "Port22", sshTarget: "qa@example.invalid", port: 22, projectPath: "/fixture/shared" };
  assert.equal((await page.request.post(url + "/api/profiles", { data: ssh })).status(), 201);
  const endpoints = JSON.stringify({ schemaVersion: 1, profiles: [
    { ...ssh, name: "Alias" }, { ...ssh, name: "Port2222", port: 2222 },
    { ...ssh, name: "ConfiguredPort", port: undefined }, project("TransferGamma")
  ] });
  async function importEndpoints(added, skipped) {
    const result = page.waitForResponse(res => res.url().endsWith("/api/profiles/import"));
    await send(endpoints);
    const body = await (await result).json();
    assert.deepEqual(body.imported.map(p => p.name), added);
    assert.deepEqual(body.skipped, skipped);
    await card.getByRole("status").getByText(`Импортировано проектов: ${added.length}; пропущено: ${skipped.length}.`).waitFor();
  }
  await importEndpoints(["Port2222", "ConfiguredPort", "TransferGamma"], ["Alias"]);
  await importEndpoints([], ["Alias", "Port2222", "ConfiguredPort", "TransferGamma"]);
  const { bundle } = await (await page.request.get(url + "/api/profiles/export")).json();
  const copied = bundle.profiles.filter(p => p.sshTarget === ssh.sshTarget && p.projectPath === ssh.projectPath);
  assert.deepEqual(new Set(copied.map(p => p.port)), new Set([22, 2222, undefined]));
  await page.keyboard.press("Escape"); await settings.waitFor({ state: "detached" });
  assert.equal(await page.locator(".project-open").filter({ hasText: "TransferBeta" }).count(), 1);
  assert(await unrelated.isVisible()); assert.equal(await page.locator(".chat-errors").getByRole("alert").count(), 1);
  assert(await connected.isVisible()); assert.equal(await draft.inputValue(), "Неотправленная задача");
  assert.equal(await draft.evaluate(editor => editor.selectionStart), 0);
}
