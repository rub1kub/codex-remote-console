import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testModelCatalogFocus(page, url) {
  page.setDefaultTimeout(4500);
  const profile = { id: "catalog-focus", name: "Каталог QA", mode: "local", projectPath: "/fixture/catalog-focus", model: "fixture-main" };
  const model = (id, displayName) => ({ id, model: id, displayName, isDefault: id === profile.model,
    defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "" }] });
  const main = model("fixture-main", "Основная модель"), temporary = model("fixture-temp", "Временная модель");
  const next = model("fixture-next", "Новая модель");
  const operations = [], events = new EventEmitter();
  let emit;
  const catalog = data => emit({ type: "models", result: { data } });
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    reasoningLevel: "medium", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  page.on("request", r => {
    if (r.method() === "PATCH") operations.push(new URL(r.url()).pathname);
  });
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") {
        emit({ type: "connection", status: "connected", profile });
        catalog([main, temporary]);
      }
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
      if (request.type === "listModels") events.emit("catalog");
      if (request.type === "sendMessage") operations.push("sendMessage");
    });
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Подключить «Каталог QA»" }).click();
  const picker = page.getByTitle("Модель и режим ответа", { exact: true });
  const composer = page.locator(".composer textarea"), draft = "Черновик во время обновления каталога";
  await composer.fill(draft);
  const popover = page.locator(".settings-popover");
  const disclosure = popover.locator(".popover-disclosure").filter({ hasText: "Модель" });
  const option = name => popover.getByRole("button", { name, exact: true });
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const issues = [];
  async function open() {
    const requested = once(events, "catalog", { signal: AbortSignal.timeout(4500) });
    await picker.press("Enter");
    await requested;
    await disclosure.press("Enter");
  }
  await open();
  const old = option("Временная модель");
  for (let steps = 0; steps < 4 && !await focused(old); steps++) await page.keyboard.press("Tab");
  assert(await focused(old));
  catalog([main, next]); await old.waitFor({ state: "detached" });
  await option("Новая модель").waitFor();
  if (await focused(disclosure)) {
    await page.keyboard.press("Tab");
    if (!await popover.evaluate(el => el.contains(document.activeElement))) issues.push("Tab left the open picker");
  } else {
    issues.push("The removed option did not return focus to the model disclosure");
  }
  await page.keyboard.press("Escape"); await popover.waitFor({ state: "detached" });
  if (!await focused(picker)) issues.push("Escape did not restore focus to the opener");

  await open(); await option("Новая модель").focus();
  await composer.evaluate(el => { el.focus(); el.setSelectionRange(5, 5); });
  catalog([main, temporary]); await option("Временная модель").waitFor();
  assert(await focused(composer), "A late catalog stole focus from the draft");
  assert.equal(await composer.evaluate(el => el.selectionStart), 5);
  assert.equal(await composer.inputValue(), draft);
  assert.match(await picker.innerText(), /Основная модель\s*Средний/);
  assert.deepEqual(operations, []);
  assert.deepEqual(issues, []);
}

export async function testModelSelection(page, url) {
  page.setDefaultTimeout(5000);
  const profile = { id: "fixture-model", name: "Каталог", mode: "local", projectPath: "/fixture/model", model: "fixture-full" };
  const row = (model, displayName, efforts, isDefault) => ({ id: model, model, displayName, isDefault,
    defaultReasoningEffort: efforts[0], supportedReasoningEfforts: efforts.map(reasoningEffort => ({ reasoningEffort, description: "" })) });
  const catalog = [row("fixture-full", "Полная", ["low", "high"], true), row("fixture-medium", "Один уровень", ["medium"], false)];
  catalog[0].serviceTiers = [{ id: "priority", name: "Fast" }];
  const thread = { id: "queue-model", name: "Очередь QA", preview: "Очередь QA", cwd: profile.projectPath,
    updatedAt: 12, createdAt: 10, source: "cli", status: "idle", turns: [] };
  const events = new EventEmitter(), sends = [];
  let queueMode = false, finish, holdModel;
  const writes = [], models = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/profiles/fixture-model", async r => {
    const body = r.request().postDataJSON();
    assert.equal(typeof body.model, "string", "clearing the model must send an explicit empty value");
    const hold = holdModel; holdModel = undefined;
    models.push(body.model);
    if (!hold?.fail) profile.model = body.model;
    const snapshot = { ...profile };
    if (hold) { hold.entered(); await hold.gate; }
    return hold?.fail ? r.fulfill({ status: 403, json: { error: "Отказ выбора модели" } }) : r.fulfill({ json: { profile: snapshot } });
  });
  await page.route("**/api/preferences", r => {
    if (r.request().method() === "PATCH") {
      writes.push(r.request().postDataJSON());
      return r.fulfill({ status: 403, json: { error: "Запись уровня запрещена" } });
    }
    return r.fulfill({ json: { preferences: { reasoningLevel: "low", responseSpeed: "fast", autoCheckUpdates: false, autoCheckAppUpdates: false } } });
  });
  let releaseCheckpoint, submitted;
  const checkpoint = new Promise(resolve => { releaseCheckpoint = resolve; });
  await page.route("**/api/project/checkpoint", async r => { await checkpoint; await r.fulfill({ json: {} }); });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "connect" || q.type === "listModels") emit({ type: "models", result: { data: catalog } });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
    if (q.type === "sendMessage") {
      if (queueMode) {
        sends.push(q);
        const id = "turn-" + sends.length, report = (method, status) =>
          emit({ type: "notification", message: { method, params: { threadId: thread.id, turn: { id, status } } } });
        emit({ type: "turn", clientTaskId: q.clientTaskId, result: { threadId: thread.id, turn: { id } } });
        report("turn/started", "inProgress");
        finish = () => report("turn/completed", "completed");
        events.emit("sent"); return;
      }
      submitted = q;
      emit({ type: "error", operation: "sendMessage", clientTaskId: q.clientTaskId, notSent: true, message: "Тестовый транспорт получил запрос" });
    }
  }));
  const picker = page.getByTitle("Модель и режим ответа");
  const option = name => page.locator(".settings-popover").getByRole("button", { name, exact: true });
  async function choose(name) {
    await picker.click();
    await page.locator(".popover-disclosure").filter({ hasText: "Модель" }).click();
    await option(name).click();
  }
  const savedModel = (model) => page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith("/fixture-model") &&
    (model === undefined || r.request().postDataJSON().model === model));
  async function selectModel(name) {
    await Promise.all([savedModel(), choose(name)]);
  }
  await page.goto(url);
  await page.getByRole("button", { name: "Подключить «Каталог»" }).click();
  const composer = page.locator(".composer textarea");
  await composer.fill("До отмены");
  await picker.press("Enter");
  await page.keyboard.press("Tab");
  assert(await page.locator(".popover-option:focus").count(), "Tab did not enter the open model picker");
  await page.keyboard.press("Escape");
  await page.locator(".settings-popover").waitFor({ state: "detached" });
  assert(await picker.evaluate(el => el === document.activeElement), "Escape dropped focus instead of returning to the model picker");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  assert(await composer.evaluate(el => el === document.activeElement), "draft is no longer next to its controls in tab order");
  assert.equal(await composer.inputValue(), "До отмены");
  assert.deepEqual([writes, models, sends], [[], [], []]);
  await picker.press("Enter");
  await composer.click();
  await page.locator(".settings-popover").waitFor({ state: "detached" });
  assert(await composer.evaluate(el => el === document.activeElement), "outside click should keep focus at its destination");
  await picker.click(); await option("Высокий").click();
  await page.getByRole("alert").filter({ hasText: "Запись уровня запрещена" }).waitFor();
  await picker.getByText("Низкий").waitFor();
  await selectModel("Один уровень");
  await picker.getByText("Средний").waitFor();
  assert(await picker.evaluate(el => el === document.activeElement), "applying a model dropped focus");
  await picker.click();
  assert.equal(await option("Средний").locator("svg").count(), 1);
  assert.equal(await option("Низкий").count(), 0);
  await picker.click();
  await composer.fill("Тестовая задача");
  const created = page.waitForRequest("**/api/project/checkpoint");
  await composer.press("Enter"); await created;
  try {
    await selectModel("по умолчанию");
    await picker.getByText("Низкий").waitFor();
  } finally { releaseCheckpoint(); }
  // The pending task keeps the settings shown when the user sent it.
  await page.getByRole("alert").filter({ hasText: "Тестовый транспорт получил запрос" }).waitFor({ timeout: 5000 });
  assert.equal(submitted.model, "fixture-medium"); assert.equal(submitted.effort, "medium");
  assert.deepEqual(models, ["fixture-medium", ""]);
  assert.deepEqual(writes, [{ reasoningLevel: "high" }], "model switches rewrote the user's saved reasoning preference");

  queueMode = true;
  await page.locator(".thread-main").filter({ hasText: thread.name }).click();
  async function expectSent(label, trigger) {
    try { await Promise.all([once(events, "sent", { signal: AbortSignal.timeout(5000) }), trigger()]); }
    catch (error) { throw new Error("Missing send: " + label + "; sent " + sends.length, { cause: error }); }
  }
  const queue = page.locator(".send-button.queue");
  await composer.fill("initial");
  await expectSent("initial", () => page.locator(".send-button:not(.queue):not(.stop)").click());
  await selectModel("Один уровень"); await composer.fill("A"); await queue.click();
  await selectModel("Полная"); await composer.fill("B"); await queue.click();
  await expectSent("A", finish);
  await selectModel("Один уровень");
  await expectSent("B", finish); finish();
  assert.deepEqual(sends.slice(1).map(q => [q.text, q.model, q.effort, q.serviceTier]), [
    ["A", "fixture-medium", "medium", null], ["B", "fixture-full", "low", "priority"]
  ]);
  for (const fail of [false, true]) {
    await selectModel("по умолчанию");
    let release, entered;
    const begun = new Promise(resolve => { entered = resolve; });
    holdModel = { fail, entered, gate: new Promise(resolve => { release = resolve; }) };
    const first = savedModel("fixture-medium"), last = savedModel("fixture-full");
    await choose("Один уровень"); await begun;
    await choose("Полная");
    try {
      await composer.fill("while pending");
      await expectSent("optimistic model", () => page.locator(".send-button:not(.queue):not(.stop)").click());
      assert.equal(sends.at(-1).model, "fixture-full"); finish();
    } finally { release(); }
    await Promise.all([first, last]);
    await composer.fill("after replies");
    await expectSent("confirmed model", () => page.locator(".send-button:not(.queue):not(.stop)").click());
    assert.equal(sends.at(-1).model, "fixture-full", "late response replaced the last model choice"); finish();
    assert.equal(profile.model, "fixture-full");
    assert.equal(await page.getByRole("alert").filter({ hasText: "Отказ выбора модели" }).count(), 0);
  }
  // A genuinely rejected latest choice still rolls back and can be retried.
  holdModel = { fail: true, entered() {}, gate: Promise.resolve() };
  await selectModel("Один уровень");
  const failure = page.getByRole("alert").filter({ hasText: "Отказ выбора модели" });
  await failure.waitFor(); await picker.getByText("Низкий").waitFor();
  assert.equal(profile.model, "fixture-full");
  await selectModel("Один уровень"); await failure.waitFor({ state: "detached" });
  await picker.getByText("Средний").waitFor(); assert.equal(profile.model, "fixture-medium");
}
