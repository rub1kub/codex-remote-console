import assert from "node:assert/strict";

// Real renderer and local profile store; only the remote history is synthetic.
export async function testThreadOrder(page, base) {
  const profiles = [];
  for (const name of ["Sort A", "Sort B"]) {
    const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name, projectPath: "/fixture" } });
    assert(res.ok());
    profiles.push((await res.json()).profile);
  }
  const ids = ["PinA", "PinB", "Today", "Yesterday", "Earlier"];
  for (const p of profiles) for (const id of ids.slice(0, 2)) {
    assert((await page.request.patch(base + "/api/thread-metadata/" + id, { data: { profileId: p.id, pinned: true } })).ok());
  }
  const now = Math.floor(Date.now() / 1000);
  const history = ids.map((id, i) => ({ id, name: id, updatedAt: now - [0, 1, 0, 86400, 1209600][i],
    createdAt: 10, cwd: "/fixture", preview: id, source: "cli", status: "idle" }));
  let reads = 0, emit;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw);
    emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile: profiles.find(p => p.id === q.profileId) });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: history } });
    if (q.type === "readThread") { reads++; emit({ type: "thread", viewId: q.viewId,
      result: { thread: { ...history.find(t => t.id === q.threadId), turns: [] } } }); }
  }));
  page.setDefaultTimeout(5000);
  const row = id => page.locator(`.thread-row[data-thread-id="${id}"]`);
  const main = id => row(id).locator(".thread-main");
  const connect = name => page.getByRole("button", { name: name + ". Не подключено", exact: true }).click();
  const order = (...want) => page.waitForFunction(w => Array.from(document.querySelectorAll(".thread-row"), el => el.dataset.threadId).join(",") === w, want.join(","));
  async function drag(a, b, side) {
    const target = row(b), box = await target.boundingBox();
    await main(a).dragTo(target, { targetPosition: { x: 45, y: side === "before" ? 4 : Math.floor(box.height) - 5 } });
  }
  await page.goto(base);
  await connect("Sort A");
  await order(...ids);
  await page.locator(".thread-main[draggable=true]").first().waitFor();
  const initialReads = reads;
  await drag("Earlier", "Today", "before");
  await order("PinA", "PinB", "Earlier", "Today", "Yesterday");
  await page.getByText("Мой порядок", { exact: true }).waitFor();
  await drag("Earlier", "Today", "after");
  await order("PinA", "PinB", "Today", "Earlier", "Yesterday");
  await drag("PinB", "PinA", "before");
  await order("PinB", "PinA", "Today", "Earlier", "Yesterday");
  const snapshot = async () => (await (await page.request.get(base + "/api/thread-metadata")).json()).threadOrders;
  const saved = await snapshot();
  assert.deepEqual(saved[profiles[0].id], { pinned: ["PinB", "PinA"], recent: ["Today", "Earlier", "Yesterday"] });
  await drag("Earlier", "PinB", "before");
  assert.deepEqual(await snapshot(), saved, "drag crossed the pinned boundary");
  assert.equal(reads, initialReads, "drag opened a chat");
  await page.reload();
  await connect("Sort A"); await order("PinB", "PinA", "Today", "Earlier", "Yesterday");
  await main("Yesterday").press("Alt+ArrowUp");
  await order("PinB", "PinA", "Today", "Yesterday", "Earlier");
  await page.getByPlaceholder("Поиск чатов").fill("sample");
  assert.equal(await main("Earlier").getAttribute("draggable"), "false");
  await page.getByPlaceholder("Поиск чатов").fill("");
  await connect("Sort B"); await order(...ids);
  await connect("Sort A"); await order("PinB", "PinA", "Today", "Yesterday", "Earlier");
  await main("Earlier").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Переместить выше" }).click();
  await order("PinB", "PinA", "Today", "Earlier", "Yesterday");
  await main("Earlier").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Вернуть порядок по дате" }).click();
  await page.getByText("Ранее", { exact: true }).waitFor();
  await order("PinB", "PinA", "Today", "Yesterday", "Earlier");
  assert.deepEqual((await snapshot())[profiles[0].id], { pinned: ["PinB", "PinA"] });
  await main("Today").click();
  await page.locator(".chat-title h1", { hasText: "Today" }).waitFor();
  const editor = page.locator(".composer textarea");
  await editor.fill("Черновик первого проекта");
  const [a, b] = profiles.map(p => p.id);
  const path = id => "/api/profiles/" + id + "/thread-order";
  let release, attemptsA = 0, attemptsB = 0;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**" + path(a), async route => {
    if (++attemptsA !== 1) return route.continue();
    await gate;
    return route.fulfill({ status: 403, json: { error: "Тестовый отказ" } });
  });
  await page.route("**" + path(b), route => { attemptsB++; return route.continue(); });
  const notices = page.locator(".thread-order-notice");
  const unrelated = "Независимая ошибка архива";
  const alert = page.locator(".chat-errors").getByRole("alert").filter({ hasText: unrelated });
  const refuseArchive = () => emit({ type: "error", operation: "archiveThread", threadId: "fixture", message: unrelated });
  const failed = page.waitForResponse(r => r.url().endsWith(path(a)) && r.status() === 403);
  await main("Yesterday").press("Alt+ArrowUp");
  try {
    await notices.getByText("Сохраняю порядок чатов…").waitFor();
    assert.equal(await main("Yesterday").getAttribute("draggable"), "false");
    await main("Yesterday").press("Alt+ArrowUp");
    await connect("Sort B"); await order(...ids);
    assert.equal(await notices.count(), 0);
    await main("Yesterday").press("Alt+ArrowUp");
    await order("PinA", "PinB", "Yesterday", "Today", "Earlier");
    assert.deepEqual((await snapshot())[b]?.recent, ["Yesterday", "Today", "Earlier"]);
    refuseArchive(); await alert.waitFor();
  } finally { release(); }
  await failed;
  assert.equal(await notices.count(), 0); assert(await alert.isVisible());
  await connect("Sort A"); await order("PinB", "PinA", "Today", "Yesterday", "Earlier");
  await notices.getByText(/Не удалось сохранить порядок чатов/).waitFor();
  assert.equal(await editor.inputValue(), "Черновик первого проекта");
  refuseArchive(); await alert.waitFor();
  await main("Yesterday").press("Alt+ArrowUp"); await order("PinB", "PinA", "Yesterday", "Today", "Earlier");
  await notices.waitFor({ state: "detached" });
  assert(await alert.isVisible()); assert.equal(await editor.inputValue(), "Черновик первого проекта");
  assert.equal(attemptsA, 2); assert.equal(attemptsB, 1);
  assert.deepEqual((await snapshot())[a]?.recent, ["Yesterday", "Today", "Earlier"]);
  console.log("thread order: drag, keyboard, menu, persistence, project isolation and reset: ok");
}
