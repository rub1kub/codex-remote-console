import assert from "node:assert/strict";

export async function testThreadMetadataScope(page, base) {
  page.setDefaultTimeout(5000);
  const profiles = [];
  for (const name of ["Проект А", "Проект Б"]) {
    const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name, projectPath: "/fixture/" + name } });
    assert(res.ok()); profiles.push((await res.json()).profile);
  }
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  let project;
  const id = "shared-session";
  // An old, ownerless record must not become the visible name of either chat.
  const legacy = { title: "Прежняя запись", pinned: true };
  assert((await page.request.patch(base + "/api/thread-metadata/" + id, { data: legacy })).ok());
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") {
      project = profiles.find(p => p.id === q.profileId);
      emit({ type: "connection", status: "connected", profile: project });
    }
    if (!project) return;
    const thread = { id, name: "Чат " + project.name, cwd: project.projectPath, updatedAt: 1, createdAt: 1, source: "cli", turns: [] };
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
  }));
  const row = page.locator('[data-thread-id="shared-session"]'), main = row.locator(".thread-main");
  const connect = name => page.getByRole("button", { name: name + ". Не подключено", exact: true }).click();
  const title = page.locator(".chat-title h1");
  const alias = "Имя только первого проекта";
  async function check(name, section) {
    await main.click();
    assert.equal(await main.getAttribute("title"), name);
    await title.getByText(name, { exact: true }).waitFor();
    assert.equal(await row.getAttribute("data-section"), section);
  }
  await page.goto(base); await connect(profiles[0].name); await main.waitFor();
  await main.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Переименовать" }).click();
  const field = page.getByRole("textbox", { name: "Название", exact: true });
  await field.fill(alias); await field.press("Enter"); await field.waitFor({ state: "detached" });
  const pin = page.waitForResponse(r => r.url().endsWith("/api/thread-metadata/" + id) && r.request().method() === "PATCH");
  await row.getByRole("button", { name: "Закрепить чат", exact: true }).click(); assert((await pin).ok());
  await connect(profiles[1].name); await check("Чат " + profiles[1].name, "recent");
  await page.reload(); await connect(profiles[0].name); await check(alias, "pinned");
  await connect(profiles[1].name); await check("Чат " + profiles[1].name, "recent");
  await main.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Привязать прежние настройки чата к этому проекту" }).click();
  await title.getByText(legacy.title, { exact: true }).waitFor();
  await check(legacy.title, "pinned");
  await connect(profiles[0].name); await check(alias, "pinned");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const endpoint = "/api/thread-metadata/" + id;
  await page.route("**" + endpoint, async r => {
    if (r.request().postDataJSON().profileId !== profiles[0].id) return r.continue();
    await gate; return r.fulfill({ status: 409, json: { error: "Тестовый отказ А" } });
  });
  const held = page.waitForRequest(r => r.url().endsWith(endpoint) && r.method() === "PATCH" && r.postDataJSON().profileId === profiles[0].id);
  const failed = page.waitForResponse(r => r.url().endsWith(endpoint) && r.status() === 409);
  const unpin = async () => {
    await main.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Открепить", exact: true }).click();
  };
  try {
    await unpin(); await held;
    await connect(profiles[1].name); await check(legacy.title, "pinned");
    const saved = page.waitForResponse(r => r.url().endsWith(endpoint) && r.ok());
    await unpin(); await saved;
  } finally { release(); }
  await failed; await check(legacy.title, "recent");
  assert.equal(await row.getByRole("alert").count(), 0);
  await connect(profiles[0].name); await check(alias, "pinned");
  await row.getByText(/Тестовый отказ А/).waitFor();
}
