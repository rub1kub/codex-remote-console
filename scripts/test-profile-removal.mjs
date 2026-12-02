import assert from "node:assert/strict";

export async function testProfileRemoval(page, url) {
  const make = id => ({ id, name: id, projectPath: "/fixture/" + id, mode: "local", codexBin: "codex" });
  let profiles = [make("Alpha"), make("Beta")], disconnects = 0;
  const deletions = [];
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/profiles/*", async r => {
    assert.equal(r.request().method(), "DELETE");
    const id = new URL(r.request().url()).pathname.split("/").pop();
    deletions.push(id);
    if (deletions.length === 2) {
      await delayed;
      return r.fulfill({ status: 403, json: { error: "Удаление запрещено для теста" } });
    }
    profiles = profiles.filter(profile => profile.id !== id);
    return r.fulfill({ json: { deleted: true } });
  });
  const thread = { id: "fixture-chat", name: "Открытый чат", preview: "Открытый чат", cwd: "/fixture/Alpha",
    updatedAt: 10, createdAt: 10, source: "cli", status: "idle" };
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile: profiles[0] });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: { ...thread, turns: [] } } });
    if (q.type === "disconnect") { disconnects++; emit({ type: "connection", status: "idle" }); }
  }));
  const dialog = page.getByRole("dialog", { name: "Удалить проект" });
  const remove = dialog.getByRole("button", { name: "Удалить", exact: true });
  const open = async id => {
    await page.locator(".project-row").filter({ hasText: id }).locator(".project-open").press("Shift+F10");
    await page.getByRole("menuitem", { name: "Удалить", exact: true }).click();
    await dialog.waitFor();
  };
  await page.goto(url);
  await page.getByRole("button", { name: "Подключить «Alpha»" }).click();
  await page.locator(".thread-main").filter({ hasText: thread.name }).click();
  await page.locator(".chat-title h1", { hasText: thread.name }).waitFor();
  const composer = page.locator(".composer textarea");
  await composer.fill("Черновик в Alpha");
  await open("Beta"); await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual(deletions, []);
  await open("Beta"); await remove.click(); await dialog.waitFor({ state: "detached" });
  await page.locator(".project-row").filter({ hasText: "Beta" }).waitFor({ state: "detached" });
  assert.equal(await composer.inputValue(), "Черновик в Alpha"); assert.equal(disconnects, 0);
  await open("Alpha"); await remove.click();
  assert(await dialog.getByRole("button", { name: "Удаляю…" }).isDisabled());
  await page.keyboard.press("Escape"); assert(await dialog.isVisible());
  release();
  await dialog.getByRole("alert").getByText(/Удаление запрещено для теста/).waitFor();
  const retry = dialog.getByRole("button", { name: "Повторить удаление" });
  assert(await retry.evaluate(el => el === document.activeElement));
  assert(await page.getByRole("button", { name: "Alpha. Подключено" }).isVisible());
  assert.equal(await composer.inputValue(), "Черновик в Alpha"); assert.equal(disconnects, 0);
  await retry.press("Enter"); await dialog.waitFor({ state: "detached" });
  await page.locator(".project-row").waitFor({ state: "detached" });
  assert.deepEqual(deletions, ["Beta", "Alpha", "Alpha"]); assert.equal(disconnects, 1);
}
