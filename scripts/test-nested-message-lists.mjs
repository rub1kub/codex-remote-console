import assert from "node:assert/strict";

export async function testNestedMessageLists(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "list-project", mode: "local", name: "Тест списков", projectPath: "/fixture/lists" };
  const reply = ["План", "", "4. Подготовка", "   - Проверить А", "   - Проверить Б", "5. Итог", "",
    "Контроль", "", "4. Подготовка", "   1. Проверить А", "   2. Проверить Б", "5. Итог  ", ""].join("\n");
  const thread = { id: "list-chat", name: "Список шагов", cwd: profile.projectPath, status: "idle", source: "cli",
    createdAt: 1, updatedAt: 1, turns: [{ id: "list-turn", status: "completed", items: [
      { type: "agentMessage", id: "list-reply", text: reply },
    ] }] };
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    theme: "dark", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false,
  } } }));
  const sent = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    sent.push(request.type);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
  }));
  let copied;
  await page.exposeFunction("copyListFixture", value => { copied = value; });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: value => window.copyListFixture(value) },
  }));

  await page.goto(base);
  await page.getByRole("button", { name: "Подключить «Тест списков»", exact: true }).click();
  await page.locator(".thread-main").filter({ hasText: thread.name }).click();
  const answer = page.locator(".message.assistant").filter({ hasText: "Проверить Б" });
  await answer.waitFor();
  const content = answer.locator(".message-content");
  assert.equal(await content.getByRole("list").count(), 4, "Missing semantic parent or nested lists");
  const main = content.locator(":scope > ol");
  assert.equal(await main.count(), 2);
  for (const [index, tag] of ["ul", "ol"].entries()) {
    const list = main.nth(index);
    assert.equal(await list.getAttribute("start"), "4");
    const steps = list.locator(":scope > li");
    assert.equal(await steps.count(), 2, "Substeps changed the main numbering");
    assert.equal(await steps.last().textContent(), "Итог");
    const parent = steps.first();
    const children = parent.locator(`:scope > ${tag} > li`);
    assert.deepEqual(await children.allTextContents(), ["Проверить А", "Проверить Б"]);
    assert((await children.first().boundingBox()).x > (await parent.boundingBox()).x + 8, "Missing visual indent");
  }
  assert(await content.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= window.innerWidth));
  await capture?.(content, "s149-nested-reply-lists");
  await answer.getByRole("button", { name: "Скопировать ответ", exact: true }).click();
  await answer.getByRole("button", { name: "Скопировано", exact: true }).waitFor();
  assert.equal(copied, reply, "Copy changed the original Markdown indentation or trailing whitespace");
  assert(!sent.includes("sendMessage"));
}
