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
  await picker.click();
  const popup = await page.locator(".settings-popover").boundingBox(), chat = await page.locator(".chat").boundingBox();
  assert(popup && popup.x >= chat.x && popup.x + popup.width <= chat.x + chat.width + 1, "model picker extends beyond its pane");
  await page.keyboard.press("Escape");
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
