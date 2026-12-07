import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdir, mkdtemp } from "node:fs/promises";
import pathModule from "node:path";

export async function testProfileSave(page, base) {
  page.setDefaultTimeout(5000);
  const api = base + "/api/profiles";
  const seed = async name => {
    const r = await page.request.post(api, { data: { mode: "local", name, projectPath: "/fixture/" + name } });
    assert(r.ok()); return (await r.json()).profile;
  };
  const b = await seed("save-QA-B"), a = await seed("save-QA-A");
  const profiles = async () => (await (await page.request.get(api)).json()).profiles;
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  const switches = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw);
    if (q.type === "connect") {
      switches.push(q.profileId);
      socket.send(JSON.stringify({ type: "connection", status: "connected", profile: a }));
    }
    if (q.type === "disconnect") switches.push("disconnect");
    if (q.type === "listThreads") socket.send(JSON.stringify({ type: "threads", viewId: q.viewId, result: { data: [] } }));
  }));
  const writes = [], events = new EventEmitter();
  await page.route(/\/api\/profiles(?:\/[^/?]+)?$/, r => {
    if (!["POST", "PATCH"].includes(r.request().method())) return r.continue();
    writes.push(r.request().method());
    events.emit("write", r);
  });
  const form = page.getByRole("dialog", { name: "Проект", exact: true });
  const name = form.getByPlaceholder("Мой проект"), path = form.getByPlaceholder("~/Projects/my-project");
  const fill = async (label, folder) => { await name.fill(label); await path.fill(folder); };
  const submit = async () => {
    const [route] = await Promise.all([
      once(events, "write", { signal: AbortSignal.timeout(6000) }).then(([r]) => r),
      form.getByRole("button", { name: "Сохранить", exact: true }).click()
    ]);
    return route;
  };
  const accept = async r => {
    const response = await r.fetch();
    assert(response.ok()); await r.fulfill({ response }); return (await response.json()).profile;
  };
  await page.goto(base);
  await page.locator(".project-row").filter({ hasText: a.name }).locator(".project-open").click();
  await page.getByRole("button", { name: a.name + ". Подключено" }).waitFor();
  const composer = page.locator(".composer textarea");
  await composer.fill("Черновик открытого проекта");
  await page.locator(".project-row").filter({ hasText: b.name }).locator(".project-open").press("Shift+F10");
  await page.getByRole("menuitem", { name: "Изменить", exact: true }).click();
  await fill("save-QA-B1", "/fixture/b1");
  const first = await submit(); assert.equal(first.request().url(), api + "/" + b.id);
  await fill("save-QA-B2", "/fixture/b2");
  const persisted = await accept(first);
  await form.getByRole("status").getByText(/новые правки/).waitFor();
  assert.equal(persisted.name, "save-QA-B1"); assert.equal(persisted.projectPath, "/fixture/b1");
  assert.equal(await name.inputValue(), "save-QA-B2"); assert.equal(await path.inputValue(), "/fixture/b2");
  assert(await path.evaluate(el => el === document.activeElement));
  assert.deepEqual(writes, ["PATCH"]);
  const denied = await submit();
  await denied.fulfill({ status: 403, json: { error: "Тестовый отказ" } });
  await form.getByRole("alert").getByText("Тестовый отказ").waitFor();
  assert.equal(await name.inputValue(), "save-QA-B2"); assert.equal(await path.inputValue(), "/fixture/b2");
  await accept(await submit()); await form.waitFor({ state: "detached" });
  const saved = (await profiles()).find(p => p.id === b.id);
  assert.equal(saved.name, "save-QA-B2"); assert.equal(saved.projectPath, "/fixture/b2");

  await page.getByRole("button", { name: "Добавить проект", exact: true }).click();
  await form.getByLabel("Где работать").selectOption("local");
  await fill("save-QA-new1", "/fixture/new1");
  const post = await submit(); await fill("save-QA-new2", "/fixture/new2");
  const created = await accept(post);
  await form.getByRole("status").getByText(/новые правки/).waitFor();
  assert.equal(await name.inputValue(), "save-QA-new2"); assert.equal(await path.inputValue(), "/fixture/new2");
  assert.deepEqual(writes, ["PATCH", "PATCH", "PATCH", "POST"]);
  const patch = await submit(); assert.equal(patch.request().url(), api + "/" + created.id);
  await accept(patch); await form.waitFor({ state: "detached" });
  const all = await profiles(), matching = all.filter(p => p.name.startsWith("save-QA-new"));
  assert.equal(matching.length, 1); assert.equal(matching[0].id, created.id);
  assert.equal(matching[0].name, "save-QA-new2"); assert.equal(matching[0].projectPath, "/fixture/new2");
  assert.deepEqual(writes, ["PATCH", "PATCH", "PATCH", "POST", "PATCH"]);
  assert.deepEqual(switches, [a.id]); assert.equal(await composer.inputValue(), "Черновик открытого проекта");
}

export async function testProfileModeValidation(page, base, dataDir, capture) {
  page.setDefaultTimeout(4500);
  const projectPath = pathModule.join(await mkdtemp(pathModule.join(dataDir, "profile-mode-")), "Рабочая папка Ёж");
  await mkdir(projectPath);
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  const connects = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    if (request.type === "connect") connects.push(request.profileId);
  }));
  const api = `${base}/api/profiles`;
  const isCreate = request => request.method() === "POST" && request.url() === api;
  const writes = [];
  page.on("request", request => { if (isCreate(request)) writes.push(request.postDataJSON()); });
  const form = page.getByRole("dialog", { name: "Проект", exact: true });
  const open = page.locator(".sidebar").getByRole("button", { name: "Добавить проект", exact: true });
  const mode = form.getByLabel("Где работать"), host = form.getByPlaceholder("user@example.org"), port = form.getByPlaceholder("22", { exact: true });
  const sshDetails = form.getByText("Параметры SSH", { exact: true });
  const save = form.getByRole("button", { name: "Сохранить", exact: true });
  const alert = form.getByRole("alert");
  const fieldState = field => field.evaluate(el => ({ focused: el === document.activeElement,
    invalid: el.getAttribute("aria-invalid"), described: Boolean(document.getElementById(el.getAttribute("aria-describedby") ?? "")) }));

  await page.goto(base);
  await open.press("Enter");
  await form.getByPlaceholder("Мой проект").fill("Локальная форма QA");
  await form.getByPlaceholder("/srv/my-project").fill("/fixture/test");
  await sshDetails.press("Enter");
  await port.fill("70000");
  await save.press("Enter");
  await alert.waitFor();
  const targetState = await fieldState(host);
  if (targetState.invalid) await capture?.(alert, "s137-01-host-error");
  await host.fill("dev@profile.invalid");
  await sshDetails.press("Enter");
  await save.press("Enter");
  await alert.filter({ hasText: /порт|SSH port/i }).waitFor();
  const portState = await fieldState(port);
  if (portState.invalid) await capture?.(alert, "s137-02-port-error");

  await mode.selectOption("local");
  await port.waitFor({ state: "detached" });
  await form.getByPlaceholder("~/Projects/my-project").fill(projectPath);
  const pending = page.waitForResponse(response => isCreate(response.request()));
  await save.press("Enter");
  const response = await pending;
  assert.equal(response.status(), 201, "a hidden SSH port still prevents saving a local project");
  assert.deepEqual(targetState, { focused: true, invalid: "true", described: true }, "invalid host needs focus and an accessible description");
  assert.deepEqual(portState, { focused: true, invalid: "true", described: true }, "invalid port needs an open section, focus and an accessible description");
  await form.waitFor({ state: "detached" });
  const { profile } = await response.json();
  assert.equal(profile.mode, "local"); assert.equal(profile.projectPath, projectPath);
  assert.equal(writes.length, 1, "invalid SSH forms must not be sent");
  for (const key of ["sshTarget", "port", "identityFile", "password"]) assert(!Object.hasOwn(writes[0], key), `local form sent ${key}`);

  await page.getByRole("button", { name: "Локальная форма QA. Не подключено", exact: true }).press("Shift+F10");
  await page.getByRole("menuitem", { name: "Изменить", exact: true }).click();
  await mode.waitFor(); assert.equal(await mode.inputValue(), "local");
  assert.equal(await form.getByPlaceholder("~/Projects/my-project").inputValue(), projectPath);
  await page.keyboard.press("Escape"); await form.waitFor({ state: "detached" });
  await open.press("Enter"); await mode.selectOption("local");
  await page.keyboard.press("Escape"); await form.waitFor({ state: "detached" });
  assert.equal(writes.length, 1); assert.deepEqual(connects, []);
}
