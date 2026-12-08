import assert from "node:assert/strict";

export async function testNarrowChatLayout(page, base) {
  page.setDefaultTimeout(4500);
  const profile = { id: "narrow", mode: "local", name: "Учебный проект", projectPath: "/fixture/narrow" };
  const thread = { id: "chat", name: "Проверка зума", cwd: profile.projectPath, createdAt: 1, updatedAt: 1, source: "cli", turns: [] };
  const sends = [];
  let theme = "dark";
  await page.addInitScript(() => {
    localStorage.setItem("codex-remote-sidebar-width", "340");
    Object.defineProperty(navigator, "platform", { value: sessionStorage.getItem("narrow-test-platform") ?? "MacIntel" });
  });
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme, animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
    if (q.type === "sendMessage") sends.push(q);
  }));
  const sidebar = page.locator("#project-sidebar"), editor = page.locator(".composer textarea");
  const picker = page.getByTitle("Модель и режим ответа", { exact: true });
  const draft = "Сохранённый черновик";
  await page.setViewportSize({ width: 860, height: 620 });
  await page.goto(base); await page.locator(".project-open").click();
  await page.locator(".thread-main").click(); await editor.fill(draft);

  const dims = (width, height) => page.setViewportSize({ width, height });
  async function checkEditor() {
    const hit = await editor.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const point = [x + width / 2, y + height / 2];
      return { x: point[0], y: point[1], reachable: document.elementFromPoint(...point) === el };
    });
    assert(hit.reachable, "sidebar blocked a pointer click in the editor");
    const editorBox = await editor.boundingBox(), sidebarBox = await sidebar.boundingBox();
    assert(sidebarBox.x + sidebarBox.width <= editorBox.x + 1, "sidebar and editor occupy overlapping columns");
    await page.mouse.click(hit.x, hit.y);
    assert(await editor.evaluate(el => el === document.activeElement));
    assert.equal(await editor.inputValue(), draft);
  }
  await dims(491, 354); await checkEditor();
  await dims(430, 310);
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
  await dialog.getByRole("button", { name: "Поведение", exact: true }).press("Enter");
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  await checkEditor();
  const popup = page.locator(".settings-popover"), chat = page.locator(".chat");
  await picker.click();
  assert(await popup.evaluate(el => {
    const box = el.getBoundingClientRect();
    return getComputedStyle(el).position === "fixed" && box.left >= 0 && box.top >= 0 &&
      box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1;
  }), "the compact model picker must fit inside the window");
  await popup.getByRole("button", { name: "Закрыть выбор модели", exact: true }).press("Enter");
  await popup.waitFor({ state: "detached" });
  await dims(430, 400);
  await picker.click();
  const anchored = await popup.boundingBox(), chatBox = await chat.boundingBox();
  assert(anchored && anchored.x >= chatBox.x && anchored.x + anchored.width <= chatBox.x + chatBox.width + 1,
    "the anchored model picker extends beyond the chat pane");
  await page.keyboard.press("Escape");
  await dims(430, 310);
  await page.getByRole("button", { name: "Свернуть боковую панель", exact: true }).click();
  assert.equal(Math.round((await sidebar.boundingBox()).width), 58); await checkEditor();
  await page.getByRole("button", { name: "Развернуть боковую панель", exact: true }).click(); await checkEditor();
  await dims(640, 465); await checkEditor();
  await page.getByRole("button", { name: "Свернуть боковую панель", exact: true }).click();
  await page.getByRole("button", { name: "Развернуть боковую панель", exact: true }).click();
  await dims(641, 465); await checkEditor();
  await dims(1120, 700);
  assert.equal(Math.round((await sidebar.boundingBox()).width), 340, "zoom rewrote the chosen sidebar width");
  await checkEditor();

  // Exercise the alternate CSS for native caption space in the same browser.
  theme = "light";
  await page.evaluate(() => sessionStorage.setItem("narrow-test-platform", "Win32"));
  await dims(430, 310); await page.reload(); await page.locator(".project-open").click();
  await page.getByRole("heading", { name: "Проверка зума", exact: true }).waitFor();
  await checkEditor();
  await page.getByRole("button", { name: "Настройки", exact: true }).click(); await dialog.waitFor();
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual(sends, []);
}

export async function testInspectorLayout(page, base, capture) {
  page.setDefaultTimeout(4500);
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "Win32" }));
  await page.setViewportSize({ width: 660, height: 476 });
  const profile = { id: "inspector-layout", mode: "local", name: "Проект QA", projectPath: "/fixture/inspector" };
  const thread = { id: "inspector", name: "Северный каталог — подробная история задачи", cwd: profile.projectPath,
    createdAt: 1, updatedAt: 1, source: "cli", turns: [] };
  const requests = [], turn = { id: "run" };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "light", animations: false, enterToSend: true, showTaskTimer: false,
    autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
    if (request.type === "sendMessage") {
      requests.push(request.text);
      emit({ type: "turn", clientTaskId: request.clientTaskId, result: { turn } });
      emit({ type: "notification", message: { method: "turn/started", params: { threadId: thread.id, turn } } });
    }
  }));

  await page.goto(base);
  const shell = page.locator(".app-shell.platform-win"), title = shell.getByRole("heading", { name: thread.name, exact: true });
  await shell.locator(".project-open").click(); await shell.locator(".thread-main").click();
  await title.waitFor();
  await shell.getByRole("heading", { name: "В этом чате пока нет сообщений", exact: true }).waitFor();
  const editor = page.locator(".composer textarea"), request = "Синтетический ход", draft = "Текст на время ответа";
  await editor.fill(request); await editor.press("Enter");
  const open = shell.getByRole("button", { name: "Открыть детали задачи", exact: true });
  const close = shell.getByRole("button", { name: "Закрыть детали задачи", exact: true });
  const settings = shell.getByRole("button", { name: "Настройки", exact: true });
  const inspector = shell.getByRole("complementary", { name: "Детали текущей задачи", exact: true });
  await open.waitFor();
  await editor.fill(draft); await editor.press("ArrowLeft");
  const caret = await editor.evaluate(el => el.selectionStart);

  const overlaps = [];
  for (const [width, height] of [[660, 476], [620, 447], [430, 310]]) {
    await page.setViewportSize({ width, height });
    await open.press("Enter"); await inspector.waitFor();
    const layout = await inspector.evaluate(el => {
      const chat = el.closest(".chat"), header = chat.querySelector(".chat-header");
      const bounds = el.getBoundingClientRect(), headerBottom = header.getBoundingClientRect().bottom;
      const chatLeft = chat.getBoundingClientRect().left;
      const controls = [...header.querySelectorAll("button")].filter(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return !button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }).map(button => button.getAttribute("aria-label"));
      return { headerOverlap: Math.round(headerBottom - bounds.top), leftOverflow: Math.round(chatLeft - bounds.left), controls };
    });
    const ok = layout.headerOverlap <= 1 && layout.leftOverflow <= 1 && layout.controls.length === 0;
    if (width !== 660 || !ok) await capture?.(shell, `s236-inspector-${width}-${ok ? "fixed" : "before"}`);
    if (!ok) overlaps.push({ width, ...layout });
    if (ok && width === 620) {
      // The settings trigger stays clickable even with the overlaid inspector open.
      await settings.click();
      const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
      await dialog.waitFor(); await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
      assert(await inspector.isVisible());
    }
    if (ok && width === 430) {
      // The shorter panel scrolls to the bottom action without shifting the chat.
      const stop = inspector.getByRole("button", { name: "Остановить задачу", exact: true });
      await stop.scrollIntoViewIfNeeded();
      assert(await stop.evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }), "the last inspector action is clipped at 430px");
      await inspector.getByRole("button", { name: "Закрыть детали", exact: true }).click();
    } else if (ok) {
      await close.click();
    } else {
      await close.press("Enter"); // Keep measuring the other widths on an unfixed build.
    }
    await inspector.waitFor({ state: "detached" });
  }
  assert.deepEqual(overlaps, [], "The open inspector overlays the header or escapes the chat column");
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await editor.evaluate(el => el.selectionStart), caret);
  assert.deepEqual(requests, [request]);
}
