import assert from "node:assert/strict";

export async function testSidebarWidth(page, url) {
  await page.setViewportSize({ width: 1120, height: 700 });
  let compactMode = false;
  const profile = { id: "sidebar-qa", mode: "local", name: "Проверка панели", projectPath: "/fixture/sidebar" };
  const thread = { id: "sidebar-chat", name: "Открытый чат", cwd: profile.projectPath, source: "cli",
    status: "idle", createdAt: 1, updatedAt: 1, turns: [] };
  const operations = [];
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    compactMode, animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false
  } } }));
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
    if (["readThread", "sendMessage"].includes(request.type)) operations.push(request.type);
  }));
  const pane = page.locator("#project-sidebar");
  const separator = page.getByRole("separator", { name: "Изменить ширину боковой панели" });
  const assertWidth = async expected => {
    await page.waitForFunction(value => {
      const pane = document.querySelector("#project-sidebar");
      return pane && Math.round(pane.getBoundingClientRect().width) === value &&
        Number(pane.querySelector('[role="separator"]').getAttribute("aria-valuenow")) === value;
    }, expected, { timeout: 3000 });
  };
  await page.goto(url);
  const toggle = page.locator(".titlebar-sidebar-toggle");
  await toggle.focus(); await page.keyboard.press("Tab");
  assert(await separator.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
  const initial = Math.round((await pane.boundingBox()).width);
  await assertWidth(initial);
  await page.keyboard.press("Enter"); await assertWidth(58);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Enter"); await assertWidth(initial);
  await page.keyboard.press("ArrowRight"); await assertWidth(initial + 10);
  await page.keyboard.press("ArrowLeft"); await assertWidth(initial);
  await page.keyboard.press("End"); await assertWidth(340);
  await page.keyboard.press("ArrowRight"); await assertWidth(340);
  await page.keyboard.press("Home"); await assertWidth(58);
  await page.keyboard.press("Enter"); await assertWidth(340);
  await page.reload(); await assertWidth(340);
  await separator.focus(); await page.keyboard.press("Home"); await assertWidth(58);
  await page.keyboard.press("ArrowRight"); await assertWidth(240);
  await page.keyboard.press("ArrowLeft"); await assertWidth(58);
  assert(await separator.evaluate(el => el === document.activeElement));
  // Pointer reset and keyboard control share a persisted width, even if the
  // chosen width equals the large-screen default on a narrower viewport.
  await page.keyboard.press("End"); await assertWidth(340);
  await separator.dblclick(); await assertWidth(282);
  compactMode = true;
  await page.reload(); await assertWidth(282);
  await separator.focus(); await page.keyboard.press("Enter"); await assertWidth(58);
  await page.keyboard.press("Enter"); await assertWidth(282);

  await page.locator(".project-open").click();
  await page.locator(`[data-thread-id="${thread.id}"] .thread-main`).click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  const editor = page.locator(".composer textarea"), draft = "Ширина панели не меняет черновик";
  await editor.fill(draft);
  await separator.focus(); await page.keyboard.press("ArrowRight"); await assertWidth(292);
  // Effective width of a 1120 px window at 150%.
  await page.setViewportSize({ width: 747, height: 467 });
  assert(await separator.isHidden());
  await page.waitForFunction(() => !document.activeElement?.matches(".sidebar-resize-handle"));
  assert(await toggle.evaluate(el => el === document.activeElement && el.matches(":focus-visible")),
    "Hiding the focused separator should move visible focus to the sidebar toggle");
  await page.keyboard.press("Tab");
  const addProject = page.getByRole("button", { name: "Добавить проект", exact: true });
  assert(await addProject.evaluate(el => el === document.activeElement), "Tab should continue in the sidebar");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1120, height: 700 });
  await assertWidth(292);
  await page.setViewportSize({ width: 860, height: 620 });
  assert(await separator.isHidden());
  assert(await addProject.evaluate(el => el === document.activeElement), "Hiding an unfocused separator must leave focus alone");
  assert.equal(await page.locator(".chat-title h1").textContent(), thread.name);
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(operations, ["readThread"]);
}

export async function testSidebarMotion(page, base) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 1120, height: 700 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const profile = { id: "sidebar-motion", mode: "local", name: "Движение панели", projectPath: "/fixture/sidebar" };
  const sends = [];
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: true, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    if (request.type === "sendMessage") sends.push(request.type);
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  await page.locator("main.motion-on").waitFor();
  const editor = page.locator(".composer textarea"), draft = "Черновик при смене системной анимации";
  await editor.fill(draft);
  const toggle = page.locator(".titlebar-sidebar-toggle");
  const pane = page.locator("#project-sidebar");
  const expandedWidth = (await pane.boundingBox()).width, collapsedWidth = 58;
  const waitWidth = width => page.waitForFunction(expected =>
    Math.abs(document.querySelector("#project-sidebar").getBoundingClientRect().width - expected) < 0.1, width);
  async function sampleToggle() {
    await toggle.evaluate(button => {
      window.sidebarMotionSample = new Promise(resolve => {
        button.addEventListener("click", () => {
          const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
          const pane = document.querySelector("#project-sidebar");
          const widths = [];
          function sample() {
            widths.push(pane.getBoundingClientRect().width);
            if (widths.length === 5) resolve({ reduce, widths });
            else requestAnimationFrame(sample);
          }
          requestAnimationFrame(sample);
        }, { once: true });
      });
    });
    await toggle.press("Enter");
    return page.evaluate(() => window.sidebarMotionSample);
  }

  const normal = await sampleToggle();
  assert.equal(normal.reduce, false);
  assert(normal.widths.some(width => width > collapsedWidth + 2 && width < expandedWidth - 2), "Fixture did not observe a spring under no-preference");
  await waitWidth(collapsedWidth);
  await toggle.press("Enter");
  // The expanded CSS class applies before the first spring frame. Wait for
  // the final inline width, not that transient full-width frame.
  await page.waitForFunction(width => document.querySelector("main.command-studio").style.getPropertyValue("--sidebar-width") === `${width}px`, expandedWidth);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await sampleToggle();
  assert.equal(reduced.reduce, true);
  assert(reduced.widths.every(width => Math.abs(width - collapsedWidth) < 1),
    "The first toggle after enabling reduced motion animated: " + reduced.widths.join(", "));

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await toggle.press("Enter");
  await page.waitForFunction(([low, high]) => {
    const width = document.querySelector("#project-sidebar").getBoundingClientRect().width;
    return width > low + 2 && width < high - 2;
  }, [collapsedWidth, expandedWidth]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const afterChange = await pane.evaluate(el => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(el.getBoundingClientRect().width)));
  }));
  assert(Math.abs(afterChange - expandedWidth) < 1, "Enabling reduced motion did not settle a running spring");
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sends, []);
}
