import assert from "node:assert/strict";

export async function testNestedMessageLists(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "list-project", mode: "local", name: "Тест списков", projectPath: "/fixture/lists" };
  const reply = ["План", "", "4. Подготовка", "   - Проверить А", "   - Проверить Б", "5. Итог", "",
    "Контроль", "", "4. Подготовка", "   1. Проверить А", "   2. Проверить Б", "5. Итог  ", ""].join("\n");
  const address = `https://example.invalid/${"segment0123456789".repeat(19)}/S176-END`;
  const quotedReply = ["1. Родительский шаг.", "   - Подпункт до цитаты.", "     > Текст перед адресом.",
    `     > [${address}](${address})`, "     > Текст после адреса.", "   - Соседний подпункт.", "2. Следующий шаг."].join("\n");
  const thread = { id: "list-chat", name: "Список шагов", cwd: profile.projectPath, status: "idle", source: "cli",
    createdAt: 1, updatedAt: 1, turns: [
      { id: "list-turn", status: "completed", items: [{ type: "agentMessage", id: "list-reply", text: reply }] },
      { id: "quote-turn", status: "completed", items: [
        { type: "userMessage", id: "quote-prompt", content: [{ type: "text", text: "Пример цитаты в подпункте" }] },
        { type: "agentMessage", id: "quoted-reply", text: quotedReply },
      ] },
    ] };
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

  const quoted = page.locator(".message.assistant").filter({ hasText: "Текст перед адресом." });
  const quote = quoted.locator("blockquote");
  const marker = quote.locator(".file-reference");
  await quote.waitFor();
  const layout = () => quote.evaluate(el => {
    const article = el.closest("article"), body = el.closest(".message-body"), history = el.closest(".messages");
    const range = document.createRange();
    range.selectNodeContents(el.querySelector(".file-reference"));
    const width = Math.round(body.getBoundingClientRect().width), available = Math.round(article.getBoundingClientRect().width);
    return { width, available, lines: range.getClientRects().length, overflow: history.scrollWidth > history.clientWidth,
      nested: !!el.closest("li") };
  });
  const wide = await layout();
  assert(wide.width > wide.available - 60 && wide.lines < 15 && !wide.overflow, JSON.stringify(wide));
  const draft = page.locator(".composer textarea");
  await draft.fill("Неотправленный черновик S176");
  await page.setViewportSize({ width: 491, height: 354 }); // 860×620 at 175% native zoom.
  const narrow = await layout();
  await quote.evaluate(el => el.scrollIntoView({ block: "start" }));
  await capture?.(page.locator(".messages"), narrow.nested && narrow.width >= narrow.available - 1 ? "s176-zoom-fixed" : "s176-zoom-narrow");
  assert(narrow.width >= narrow.available - 1 && narrow.lines < 25 && !narrow.overflow && narrow.nested,
    "a quoted reply did not use the available width or stay in its substep: " + JSON.stringify(narrow));
  const steps = quoted.locator(".message-content > ol > li");
  assert.equal(await steps.count(), 2);
  assert.equal(await steps.first().locator("ul > li").count(), 2);
  assert.equal(await steps.last().textContent(), "Следующий шаг.");
  assert.equal(await marker.textContent(), address);
  assert.equal(await marker.getAttribute("title"), address);
  assert.equal(await quoted.getByRole("link").count(), 0);
  await page.getByRole("button", { name: "Свернуть боковую панель", exact: true }).click();
  const collapsed = await layout();
  assert(collapsed.width > narrow.width && collapsed.lines <= narrow.lines && !collapsed.overflow, JSON.stringify(collapsed));
  assert.equal(await draft.inputValue(), "Неотправленный черновик S176");
  assert(!sent.includes("sendMessage"));
}
