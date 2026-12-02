import assert from "node:assert/strict";

export async function testModelSelection(page, url) {
  const profile = { id: "fixture-model", name: "Каталог", mode: "local", projectPath: "/fixture/model", model: "fixture-full" };
  const row = (model, displayName, efforts, isDefault) => ({ id: model, model, displayName, isDefault,
    defaultReasoningEffort: efforts[0], supportedReasoningEfforts: efforts.map(reasoningEffort => ({ reasoningEffort, description: "" })) });
  const catalog = [row("fixture-full", "Полная", ["low", "high"], true), row("fixture-medium", "Один уровень", ["medium"], false)];
  const writes = [], models = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/profiles/fixture-model", r => {
    const body = r.request().postDataJSON();
    assert.equal(typeof body.model, "string", "clearing the model must send an explicit empty value");
    profile.model = body.model; models.push(body.model);
    return r.fulfill({ json: { profile } });
  });
  await page.route("**/api/preferences", r => {
    if (r.request().method() === "PATCH") {
      writes.push(r.request().postDataJSON());
      return r.fulfill({ status: 403, json: { error: "Запись уровня запрещена" } });
    }
    return r.fulfill({ json: { preferences: { reasoningLevel: "low", autoCheckUpdates: false, autoCheckAppUpdates: false } } });
  });
  let releaseCheckpoint, submitted;
  const checkpoint = new Promise(resolve => { releaseCheckpoint = resolve; });
  await page.route("**/api/project/checkpoint", async r => { await checkpoint; await r.fulfill({ json: {} }); });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "connect" || q.type === "listModels") emit({ type: "models", result: { data: catalog } });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    if (q.type === "sendMessage") {
      submitted = q;
      emit({ type: "error", operation: "sendMessage", clientTaskId: q.clientTaskId, notSent: true, message: "Тестовый транспорт получил запрос" });
    }
  }));
  const picker = page.getByTitle("Модель и режим ответа");
  const option = name => page.locator(".settings-popover").getByRole("button", { name, exact: true });
  async function selectModel(name) {
    await picker.click();
    await page.locator(".popover-disclosure").filter({ hasText: "Модель" }).click();
    const saved = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith("/fixture-model"));
    await option(name).click(); await saved;
  }
  await page.goto(url);
  await page.getByRole("button", { name: "Подключить «Каталог»" }).click();
  await picker.click(); await option("Высокий").click();
  await page.getByRole("alert").filter({ hasText: "Запись уровня запрещена" }).waitFor();
  await picker.getByText("Низкий").waitFor();
  await selectModel("Один уровень");
  await picker.getByText("Средний").waitFor();
  await picker.click();
  assert.equal(await option("Средний").locator("svg").count(), 1);
  assert.equal(await option("Низкий").count(), 0);
  await picker.click();
  const composer = page.locator(".composer textarea");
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
}
