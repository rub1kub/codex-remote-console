import assert from "node:assert/strict";

export async function testThreadTitles(page, base) {
  const profile = { id: "titles", name: "Проект", projectPath: "/fixture/titles", mode: "local" };
  const prefix = "Отчёт о проверке большого проекта и согласовании изменений с командой — ";
  const threads = ["Северный филиал", "Южный филиал"].map((suffix, index) => ({
    id: "title-" + index, name: prefix + suffix, updatedAt: 12 - index, createdAt: 10,
    cwd: profile.projectPath, source: "cli", preview: "", turns: []
  }));
  const reads = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: threads } });
    if (q.type === "readThread") {
      reads.push(q.threadId);
      emit({ type: "thread", viewId: q.viewId, result: { thread: threads.find(t => t.id === q.threadId) } });
    }
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  const row = page.locator('[data-thread-id="title-1"] .thread-main'), label = row.locator("span").first();
  await row.waitFor();
  assert(await label.evaluate(el => el.scrollWidth > el.clientWidth), "fixture must truncate at rest");
  await row.hover();
  assert.equal(await row.getAttribute("title"), threads[1].name, "hover must identify the target before opening");
  await page.keyboard.press("Tab");
  await row.focus();
  assert(await row.evaluate(el => el.matches(":focus-visible")));
  const endVisible = await label.evaluate(el => {
    const range = document.createRange(), node = el.firstChild;
    range.setStart(node, node.length - 1); range.setEnd(node, node.length);
    const last = range.getBoundingClientRect(), box = el.getBoundingClientRect();
    return last.width > 0 && last.right <= box.right + 1 && last.bottom <= box.bottom + 1;
  });
  assert(endVisible, "final letter must fit inside the focused label");
  assert.deepEqual(reads, [], "inspecting a title must not open a chat");
  await row.press("Enter");
  await page.getByRole("heading", { name: threads[1].name, exact: true }).waitFor();
  assert.deepEqual(reads, [threads[1].id]);
  assert.equal(await page.locator(".chat-title h1").getAttribute("title"), threads[1].name);
  assert.equal(await page.locator(".chat-title p").getAttribute("title"), profile.projectPath);
}
