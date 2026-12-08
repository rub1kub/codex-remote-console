import assert from "node:assert/strict";

export async function testTemplateUndo(page, base) {
  page.setDefaultTimeout(4500);
  const project = { id: "template-undo", name: "Шаблоны QA", mode: "local", projectPath: "/fixture/template-undo" };
  const thread = (id, name) => ({ id, name, cwd: project.projectPath, source: "cli", createdAt: 1, updatedAt: 1, turns: [] });
  const chats = [thread("main", "Текущий черновик"), thread("neighbor", "Соседний черновик")];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [project] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false, enterToSend: true,
  } } }));
  const sends = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile: project });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: chats } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: chats.find(c => c.id === q.threadId) } });
    if (q.type === "sendMessage") sends.push(q.type);
  }));
  const editor = page.locator(".composer textarea"), picker = page.getByRole("dialog", { name: "Шаблоны задач" });
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const undo = () => page.keyboard.press(mod + "+z");
  const redo = () => page.keyboard.press(process.platform === "win32" ? "Control+y" : mod + "+Shift+z");
  const focusIsEditor = () => editor.evaluate(el => el === document.activeElement);
  async function select(chat) {
    await page.locator(".thread-main").filter({ hasText: chat.name }).click();
    await page.locator(".chat-title h1", { hasText: chat.name }).waitFor();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  }
  async function insertTemplate() {
    await picker.getByRole("button", { name: /Проверить проект/ }).press("Enter");
    await picker.waitFor({ state: "detached" });
    assert(await focusIsEditor(), "template selection did not restore editor focus");
  }

  await page.goto(base);
  await page.locator(".project-open").click();
  await select(chats[1]);
  await editor.pressSequentially("N");
  await undo(); assert.equal(await editor.inputValue(), "", "control: normal typing cannot be undone by this shortcut");
  await redo(); assert.equal(await editor.inputValue(), "N");
  await select(chats[0]);
  const initial = ["First line", "  Second line  ", "Third line"];
  const draft = initial.join("\n");
  await editor.focus();
  for (const [index, line] of initial.entries()) {
    if (index) await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(line);
  }
  assert.equal(await editor.inputValue(), draft);
  await page.locator('.composer-box input[type="file"]').setInputFiles({
    name: "template-qa.txt", mimeType: "text/plain", buffer: Buffer.from("fixture"),
  });
  const file = page.locator(".attachment-chip").filter({ hasText: "template-qa.txt" });
  await file.waitFor();
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Шаблоны задач");
  await page.locator(".command-item").getByText("Шаблоны задач", { exact: true }).click();
  await insertTemplate();
  const expanded = await editor.inputValue();
  assert(expanded.startsWith(draft + "\n\nПроверь проект:"));
  await undo();
  assert.equal(await editor.inputValue(), draft, "one Undo must remove only the template and its separator");
  assert(await file.isVisible());
  await redo();
  assert.equal(await editor.inputValue(), expanded, "Redo must restore the same added text once");

  await editor.fill("/templates\n" + draft);
  await editor.press("Enter");
  await picker.waitFor();
  assert.equal(await editor.inputValue(), draft);
  await insertTemplate();
  assert.equal(await editor.inputValue(), expanded);
  await undo();
  assert.equal(await editor.inputValue(), draft, "Undo must not restore the consumed slash command");
  await select(chats[1]);
  assert.equal(await editor.inputValue(), "N");
  assert.equal(await file.count(), 0);
  await select(chats[0]);
  assert.equal(await editor.inputValue(), draft);
  assert(await file.isVisible());
  assert.deepEqual(sends, []);
}

export async function testTemplateLayout(page, base, capture) {
  page.setDefaultTimeout(4500);
  const project = { id: "template-layout", name: "Шаблоны QA", mode: "local", projectPath: "/fixture/template-layout" };
  const thread = { id: "chat", name: "Черновик QA", cwd: project.projectPath, source: "cli", createdAt: 1, updatedAt: 1, turns: [] };
  const draft = "Первый абзац\n\nВторой абзац", sends = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [project] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "dark", enterToSend: true, animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile: project });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
    if (request.type === "sendMessage") sends.push(request.text);
  }));
  const editor = page.locator(".composer textarea"), picker = page.getByRole("dialog", { name: "Шаблоны задач", exact: true });
  const cards = picker.locator(".template-grid button"), close = picker.getByRole("button", { name: "Закрыть шаблоны", exact: true });
  const focused = button => button.evaluate(el => el === document.activeElement);
  async function open() {
    await page.keyboard.press("Control+k");
    const search = page.getByPlaceholder("Что сделать?");
    await search.fill("Шаблоны задач"); await search.press("Enter");
    await picker.waitFor();
  }
  async function tabToLast() {
    await page.keyboard.press("Tab"); assert(await focused(close));
    for (const card of await cards.all()) {
      await page.keyboard.press("Tab"); assert(await focused(card));
    }
  }
  await page.goto(base); await page.locator(".project-open").click(); await page.locator(".thread-main").click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений", exact: true }).waitFor();
  await editor.fill(draft);
  for (const [width, height] of [[860, 620], [430, 310]]) {
    await page.setViewportSize({ width, height }); await open(); await tabToLast();
    const compact = width < 500;
    const observed = await picker.evaluate(el => {
      const panel = el.querySelector(".templates-panel"), list = el.querySelector(".template-grid");
      const last = document.activeElement, title = el.querySelector("h2"), close = el.querySelector(".modal-head button");
      const r = last.getBoundingClientRect(), p = panel.getBoundingClientRect();
      const l = getComputedStyle(list).overflowY === "visible" ? p : list.getBoundingClientRect();
      const h = title.getBoundingClientRect(), x = close.getBoundingClientRect(), focus = getComputedStyle(last);
      const ring = parseFloat(focus.outlineWidth) + parseFloat(focus.outlineOffset);
      return {
        clippedTitles: [...list.querySelectorAll("button strong")].filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent),
        headingVisible: h.top >= p.top && h.bottom <= p.bottom,
        closeReachable: close.contains(document.elementFromPoint(x.x + x.width / 2, x.y + x.height / 2)),
        focusFits: focus.outlineStyle !== "none" && r.top - ring >= Math.max(l.top, p.top) - 1 &&
          r.bottom + ring <= Math.min(l.bottom, p.bottom, innerHeight) + 1 &&
          r.left - ring >= Math.max(l.left, p.left) - 1 && r.right + ring <= Math.min(l.right, p.right) + 1,
        horizontalOverflow: list.scrollWidth > list.clientWidth + 1 || panel.scrollWidth > panel.clientWidth + 1,
        scrolledInsideList: list.scrollTop > 0 && panel.scrollTop === 0,
      };
    });
    const expected = { clippedTitles: [], headingVisible: true, closeReachable: true, focusFits: true,
      horizontalOverflow: false, scrolledInsideList: compact };
    if (compact) await capture?.(picker, `s241-templates-${observed.closeReachable ? "fixed" : "before"}`);
    assert.deepEqual(observed, expected, `Template picker obscures labels, focus or dismiss at ${width}px`);
    await page.keyboard.press("Escape"); await picker.waitFor({ state: "detached" });
    assert(await focused(editor)); assert.equal(await editor.inputValue(), draft);
  }

  await open(); await tabToLast();
  assert(await focused(picker.getByRole("button", { name: /^Улучшить UI/ })));
  await page.keyboard.press("Enter"); await picker.waitFor({ state: "detached" });
  assert(await focused(editor));
  const expanded = await editor.inputValue(), prefix = "Проверь интерфейс приложения";
  assert(expanded.startsWith(draft + "\n\n" + prefix));
  assert.equal(expanded.split(prefix).length, 2);
  assert.deepEqual(sends, []);
}
