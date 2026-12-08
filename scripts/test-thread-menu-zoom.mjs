import assert from "node:assert/strict";

export async function testThreadMenuZoom(page, base) {
  page.setDefaultTimeout(4500);
  const profile = { id: "menu-zoom", mode: "local", name: "Масштаб меню QA", projectPath: "/fixture/menu-zoom" };
  const now = Math.floor(Date.now() / 1000);
  const threads = Array.from({ length: 28 }, (_, i) => ({
    id: "zoom-" + i, name: "Чат №" + (i + 1), updatedAt: now - i, createdAt: now - 60,
    cwd: profile.projectPath, source: "cli", turns: [],
  }));
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false, historyLimit: 50,
  } } }));
  await page.route("**/api/thread-metadata", route => route.fulfill({ json: { threadMetadataByProfile: {}, threadOrders: {} } }));
  const operations = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: threads } });
    if (request.type === "readThread") {
      operations.push(request.type);
      emit({ type: "thread", viewId: request.viewId, result: { thread: threads.find(t => t.id === request.threadId) } });
    }
    if (["sendMessage", "archiveThread", "deleteThread", "forkThread", "compactThread"].includes(request.type)) operations.push(request.type);
  }));
  // Effective CSS viewport sizes of the 860×620 Electron window.
  await page.setViewportSize({ width: 491, height: 354 });
  await page.goto(base);
  await page.locator(".project-open").click();
  const row = i => page.locator(`[data-thread-id="zoom-${i}"] .thread-main`);
  const original = row(0), target = row(27), sidebar = page.locator("#project-sidebar");
  await original.click();
  await page.locator(".chat-title h1", { hasText: "Чат №1" }).waitFor();
  const editor = page.locator(".composer textarea"), draft = "Черновик без переключения чата";
  await editor.fill(draft);
  await page.locator('[data-thread-id="zoom-27"] .thread-main[draggable="true"]').waitFor();
  await row(26).focus();
  for (let hit = 0; hit < 3 && !await target.evaluate(el => el === document.activeElement); hit++) {
    await page.keyboard.press("Tab");
  }
  assert(await target.evaluate(el => el.matches(":focus-visible")), "Tab could not reach the bottom row");
  const menu = page.getByRole("menu", { name: "Действия с чатом" });
  const last = menu.getByRole("menuitem", { name: "Удалить", exact: true });
  const first = menu.getByRole("menuitem", { name: "Переместить выше", exact: true });
  const size = () => menu.evaluate(el => ({
    height: el.clientHeight, content: el.scrollHeight,
    viewport: innerHeight, scroll: el.scrollTop, top: el.getBoundingClientRect().top,
  }));
  const clipped = () => last.evaluate(button => {
    const clip = button.closest('[role="menu"]');
    const top = clip.getBoundingClientRect().top + clip.clientTop;
    return button.getBoundingClientRect().bottom - Math.min(innerHeight, top + clip.clientHeight);
  });
  const scroll = () => sidebar.evaluate(el => el.scrollTop);
  const open = async () => { await page.keyboard.press("Shift+F10"); await menu.waitFor(); };
  const close = async () => { await page.keyboard.press("Escape"); await menu.waitFor({ state: "detached" }); };
  const scrollBefore = await scroll();
  await open(); await page.keyboard.press("End");
  assert(await last.evaluate(el => el === document.activeElement));
  assert(await clipped() <= 1, "The last item should fit at 175%");
  await close();
  assert(await target.evaluate(el => el.matches(":focus-visible")));
  assert.equal(await scroll(), scrollBefore, "Escape moved a row that was already visible");

  await open();
  await page.keyboard.press("Home"); assert(await first.evaluate(el => el === document.activeElement));
  await page.keyboard.press("End"); assert(await last.evaluate(el => el === document.activeElement));
  await page.setViewportSize({ width: 430, height: 310 });
  await page.waitForFunction(() => {
    const menu = document.querySelector(".thread-context-menu")?.getBoundingClientRect();
    return menu && innerHeight === 310 && menu.bottom <= innerHeight - 7;
  });
  const issues = [];
  const lostOnResize = await clipped();
  if (lostOnResize > 1) issues.push("The active item was hidden by the resize: " + JSON.stringify(await size()));
  await page.keyboard.press("End");
  const lost = await clipped();
  if (lost > 1) issues.push("Focused item is clipped by " + Math.round(lost) + " px: " + JSON.stringify(await size()));
  await close();
  const rowFocus = await target.evaluate(el => {
    const row = el.getBoundingClientRect();
    const clip = el.closest("#project-sidebar").getBoundingClientRect();
    return { focused: el.matches(":focus-visible"), visible: row.top >= Math.max(0, clip.top) - 1
      && row.bottom <= Math.min(innerHeight, clip.bottom) + 1, bottom: Math.round(row.bottom), viewport: innerHeight };
  });
  if (!rowFocus.focused || !rowFocus.visible) issues.push("Escape restored an invisible row: " + JSON.stringify(rowFocus));
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(operations, ["readThread"]);
  assert.deepEqual(issues, []);
}
