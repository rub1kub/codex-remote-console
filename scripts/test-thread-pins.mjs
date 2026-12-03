import assert from "node:assert/strict";

// Use the real isolated metadata store. Delay/refuse only the specified PATCHes.
export async function testThreadPins(page, base) {
  page.setDefaultTimeout(5000);
  const created = await page.request.post(base + "/api/profiles", { data: { name: "Проверка закреплений", mode: "local", projectPath: "/fixture/pins" } });
  assert(created.ok()); const { profile } = await created.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  const ids = ["pin-a", "pin-b", "pin-c"];
  const threads = ids.map(id => ({ id, name: id, preview: id, cwd: profile.projectPath, updatedAt: 10, createdAt: 10, source: "cli" }));
  let sends = 0;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: threads } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: { ...threads.find(t => t.id === q.threadId), turns: [] } } });
    if (q.type === "sendMessage") sends++;
  }));
  const path = id => "/api/thread-metadata/" + id;
  assert((await page.request.patch(base + path("pin-a"), { data: { profileId: profile.id, title: "Тестовое имя" } })).ok());
  const row = id => page.locator(`.thread-row[data-thread-id="${id}"]`);
  const toggle = async (id, label) => {
    await row(id).locator(".thread-main").click({ button: "right" });
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  };
  const section = (id, value) => page.locator(`.thread-row[data-thread-id="${id}"][data-section="${value}"]`).waitFor();
  const saved = async () => (await (await page.request.get(base + "/api/thread-metadata")).json()).threadMetadataByProfile[profile.id];
  let releaseA, releaseB, committedB;
  const gateA = new Promise(resolve => { releaseA = resolve; }), gateB = new Promise(resolve => { releaseB = resolve; });
  const bStored = new Promise(resolve => { committedB = resolve; });
  const writes = [];
  let holdB = false, rejectA = true;
  await page.route("**/api/thread-metadata/pin-*", async route => {
    const id = route.request().url().split("/").pop(), { pinned } = route.request().postDataJSON();
    writes.push([id, pinned]);
    if (id === "pin-a" && rejectA) {
      rejectA = false; await gateA;
      return route.fulfill({ status: 403, json: { error: "Отказ А" } });
    }
    if (id === "pin-c") return route.fulfill({ status: 403, json: { error: "Отказ В" } });
    if (id === "pin-b" && holdB && pinned) {
      const response = await route.fetch(); committedB(); await gateB;
      return route.fulfill({ response });
    }
    return route.continue();
  });
  const connect = () => page.locator(".project-open").click();
  const settled = id => row(id).getByRole("status").waitFor({ state: "detached" });
  try {
    await page.goto(base); await connect(); await row("pin-b").locator(".thread-main").click();
    const composer = page.locator(".composer textarea");
    await composer.fill("Неотправленный черновик");
    await toggle("pin-a", "Закрепить"); await section("pin-a", "pinned");
    await toggle("pin-b", "Закрепить"); await settled("pin-b");
    assert.equal((await saved())["pin-b"]?.pinned, true);
    releaseA(); await row("pin-a").getByRole("alert").filter({ hasText: "Отказ А" }).waitFor();
    await section("pin-a", "recent"); await section("pin-b", "pinned");
    await toggle("pin-c", "Закрепить"); await row("pin-c").getByRole("alert").waitFor();
    await toggle("pin-a", "Закрепить"); await settled("pin-a");
    assert.equal(await row("pin-a").getByRole("alert").count(), 0);
    assert(await row("pin-c").getByRole("alert").isVisible());
    await toggle("pin-b", "Открепить"); await settled("pin-b");
    holdB = true;
    await toggle("pin-b", "Закрепить"); await bStored;
    await toggle("pin-b", "Открепить"); await section("pin-b", "recent");
    assert.deepEqual(writes.filter(([id]) => id === "pin-b").map(([,p]) => p), [true, false, true]);
    releaseB(); await settled("pin-b"); await section("pin-b", "recent");
    assert.deepEqual(writes.filter(([id]) => id === "pin-b").map(([,p]) => p), [true, false, true, false]);
    assert.equal((await saved())["pin-b"]?.pinned, undefined);
    assert.deepEqual((await saved())["pin-a"], { title: "Тестовое имя", pinned: true });
    assert.equal(await composer.inputValue(), "Неотправленный черновик");
    await page.reload(); await connect(); await section("pin-a", "pinned"); await section("pin-b", "recent");
    assert.equal(sends, 0);
  } finally { releaseA(); releaseB(); }
}
