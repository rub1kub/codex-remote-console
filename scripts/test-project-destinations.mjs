import assert from "node:assert/strict";

export async function testProjectDestinations(page, base, capture) {
  page.setDefaultTimeout(5000);
  const host = "qa@long-project-destination.example.invalid", folder = "/fixture/project";
  const ssh = (id, port, name = "Проект QA") => ({ id, name, mode: "ssh", sshTarget: host, port, projectPath: folder });
  const localName = "Общий проект отдела внутренних приложений и документации";
  const roots = ["Север", "Юг"];
  const duplicates = roots.map((root, index) => ({ id: `local-${index}`, name: localName, mode: "local",
    projectPath: `/fixture/${root}/Рабочие материалы и документация/Внутренние компоненты/Общий проект`,
  }));
  const profiles = [ssh("s22", 22), ssh("s2222", 2222), ssh("alias"), ssh("same", 22, "Другой проект"),
    { id: "local", name: "Локальный", mode: "local", projectPath: folder }, ...duplicates];
  const connections = [];
  let emit, disconnects = 0;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, theme: "dark", animations: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") connections.push(q.profileId);
      if (q.type === "disconnect") { disconnects++; emit({ type: "connection", status: "idle" }); }
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    });
  });
  await page.goto(base);
  const list = page.locator(".project-list");
  const group = key => list.getByRole("group", { name: key, exact: true });
  const dest = port => host + " · порт " + port;
  const project = (port, state = "Не подключено") => list.getByRole("button", {
    name: "Проект QA. " + state + ". " + dest(port), exact: true
  });
  await project(22).waitFor();
  assert.equal(await list.getByRole("group").count(), 4);
  assert.equal(await group(dest(22)).locator(".project-open").count(), 2);
  assert.equal(await group(dest(2222)).locator(".project-open").count(), 1);
  assert.equal(await group(host).locator(".server-row").textContent(), host);
  const computer = group("Этот компьютер");
  assert.equal(await computer.locator(".project-open").count(), 3);
  const duplicateRows = computer.getByRole("button", { name: `${localName}. Не подключено`, exact: true });
  const allTextFits = label => label.evaluate(el => {
    const range = document.createRange(); range.selectNodeContents(el);
    const bounds = el.getBoundingClientRect(), rects = [...range.getClientRects()].filter(rect => rect.width > 0);
    return rects.length > 0 && rects.every(rect => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 && rect.bottom <= bounds.bottom + 1);
  });
  for (const [index, root] of roots.entries()) {
    const row = duplicateRows.nth(index), label = row.locator(".project-path");
    assert.equal(await label.innerText(), `${root}/…/Общий проект`, "the compact path hides the distinguishing folder");
    assert(await allTextFits(label), "the distinguishing path is clipped at rest");
    assert.equal(await row.getAttribute("aria-description"), duplicates[index].projectPath);
    assert((await row.getAttribute("title")).includes(duplicates[index].projectPath));
  }
  const preview = page.locator(".project-focus-preview");
  const restingHeights = await duplicateRows.evaluateAll(rows => rows.map(row => row.offsetHeight));
  await page.keyboard.press("Tab"); await duplicateRows.first().focus();
  for (const [index, profile] of duplicates.entries()) {
    if (index) await page.keyboard.press("Tab");
    const row = duplicateRows.nth(index);
    assert(await row.evaluate(el => document.activeElement === el && el.matches(":focus-visible")));
    await preview.waitFor();
    const label = preview.locator("small"), name = preview.locator("strong");
    assert.equal(await label.innerText(), profile.projectPath);
    assert.equal(await name.innerText(), localName);
    assert(await allTextFits(label), "the full path overflows the keyboard preview");
    assert(await allTextFits(name), "the full project name overflows the keyboard preview");
    const box = await preview.boundingBox(), anchor = await row.boundingBox(), viewport = page.viewportSize();
    assert(box.x >= anchor.x + anchor.width && box.x + box.width <= viewport.width,
      "the keyboard preview must fit beside the project, without covering sidebar controls");
    assert(box.y >= 0 && box.y + box.height <= viewport.height, "the keyboard preview must stay in the window");
    assert.deepEqual(await duplicateRows.evaluateAll(rows => rows.map(row => row.offsetHeight)), restingHeights,
      "showing the full project path must not resize a row");
  }
  await capture?.(page, "s250-project-focus-preview");
  await page.keyboard.press("Escape"); await preview.waitFor({ state: "detached" });
  assert(await duplicateRows.last().evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
  assert.deepEqual(connections, [], "reviewing paths must not connect a project");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture?.(computer, "s142-same-name-projects");
  const toggle = page.locator(".titlebar-sidebar-toggle");
  for (const port of [22, 2222]) {
    const header = group(dest(port)).locator(".server-row"), badge = header.getByText("порт " + port, { exact: true });
    assert(await badge.isVisible());
    const rect = await header.boundingBox(), tag = await badge.boundingBox();
    assert(tag.x + tag.width <= rect.x + rect.width + 1);
    assert((await project(port).getAttribute("title")).includes(folder));
    await project(port).press("Shift+F10"); await page.getByRole("menuitem", { name: "Изменить", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Проект", exact: true });
    await form.getByText("Параметры SSH", { exact: true }).click();
    assert.equal(await form.getByLabel("Порт", { exact: true }).inputValue(), String(port));
    await page.keyboard.press("Escape"); await form.waitFor({ state: "detached" });
  }
  await toggle.click(); await page.locator(".app-shell.sidebar-collapsed, .command-studio.sidebar-collapsed").first().waitFor();
  for (const port of [22, 2222]) {
    assert(await project(port).isVisible());
    assert((await project(port).getAttribute("title")).includes(dest(port)));
  }
  await project(22).click(); await project(22, "Подключение").waitFor();
  assert.equal(await list.locator(".project-row.connecting").count(), 1);
  emit({ type: "error", operation: "connect", message: "Тестовый отказ соединения" }); emit({ type: "connection", status: "idle" });
  await project(22).waitFor(); assert.equal(await list.locator(".project-dot").count(), 0);
  await project(2222).click(); await project(2222, "Подключение").waitFor();
  emit({ type: "connection", status: "connected", profile: profiles[1] }); await project(2222, "Подключено").waitFor();
  assert.equal(await group(dest(2222)).locator(".project-dot").count(), 1); assert.equal(await list.locator(".project-dot").count(), 1);
  await toggle.click(); await project(2222, "Подключено").hover();
  await group(dest(2222)).getByRole("button", { name: "Отключить проект" }).click();
  await project(2222).waitFor(); assert.equal(await list.locator(".project-dot").count(), 0);
  await duplicateRows.last().press("Enter");
  await computer.getByRole("button", { name: `${localName}. Подключение`, exact: true }).waitFor();
  assert.deepEqual(connections, ["s22", "s2222", duplicates[1].id]); assert.equal(disconnects, 1);

  // 860×620 at 150% zoom. Tab into the inline action without a mouse hover.
  await page.setViewportSize({ width: 574, height: 414 });
  const connected = computer.getByRole("button", { name: `${localName}. Подключено`, exact: true });
  emit({ type: "connection", status: "connected", profile: duplicates[1] });
  await connected.waitFor();
  const composer = page.locator(".composer textarea"), draft = "Черновик при смене подключения";
  await composer.fill(draft);
  const disconnect = computer.getByRole("button", { name: "Отключить проект", exact: true });
  await connected.focus();
  await page.keyboard.press("Tab");
  assert(await disconnect.evaluate(el => el === document.activeElement), "Tab did not reach Disconnect");
  await page.keyboard.press("Enter");
  const original = duplicateRows.last();
  await original.waitFor();
  assert.equal(await original.getAttribute("aria-description"), duplicates[1].projectPath);
  assert(await original.evaluate(el => document.activeElement === el), "disconnecting stranded keyboard focus away from the original project");
  await page.keyboard.press("Enter");
  await computer.getByRole("button", { name: `${localName}. Подключение`, exact: true }).waitFor();
  emit({ type: "connection", status: "connected", profile: duplicates[1] });
  await connected.waitFor();
  assert.deepEqual(connections, ["s22", "s2222", duplicates[1].id, duplicates[1].id]);
  assert.equal(disconnects, 2);
  assert.equal(await composer.inputValue(), draft);
}
