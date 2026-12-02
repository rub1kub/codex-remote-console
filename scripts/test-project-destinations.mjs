import assert from "node:assert/strict";

export async function testProjectDestinations(page, base) {
  page.setDefaultTimeout(5000);
  const host = "qa@long-project-destination.example.invalid", folder = "/fixture/project";
  const ssh = (id, port, name = "Проект QA") => ({ id, name, mode: "ssh", sshTarget: host, port, projectPath: folder });
  const profiles = [ssh("s22", 22), ssh("s2222", 2222), ssh("alias"), ssh("same", 22, "Другой проект"),
    { id: "local", name: "Локальный", mode: "local", projectPath: folder }];
  const connections = [];
  let emit, disconnects = 0;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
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
  assert.equal(await group("Этот компьютер").locator(".project-open").count(), 1);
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
  assert.deepEqual(connections, ["s22", "s2222"]); assert.equal(disconnects, 1);
}
