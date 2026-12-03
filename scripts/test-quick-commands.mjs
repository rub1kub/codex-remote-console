import assert from "node:assert/strict";

export async function testQuickCommands(page, base) {
  page.setDefaultTimeout(5000);
  const api = base + "/api/profiles", name = "Команды QA";
  const valid = Array.from({ length: 20 }, (_, i) => "qa-marker-" + (i + 1));
  const excess = [...valid, "qa-extra"], seed = valid.slice(0, 2);
  const created = await page.request.post(api, { data: { name, mode: "local", projectPath: "/fixture/commands", quickCommands: seed } });
  assert.equal(created.status(), 201);
  const { profile } = await created.json();
  const endpoint = api + "/" + profile.id;
  const read = async () => (await (await page.request.get(api)).json()).profiles.find(p => p.id === profile.id).quickCommands;
  const rejected = await page.request.patch(endpoint, { data: { quickCommands: excess } });
  assert.equal(rejected.status(), 400, "excess commands must not be silently dropped");
  assert.deepEqual(await read(), seed);
  const batch = [seed, excess].map((quickCommands, i) => ({
    mode: "local", name: "Quick import QA " + i, projectPath: "/fixture/quick-import-" + i, quickCommands
  }));
  assert.equal((await page.request.post(api, { data: batch[1] })).status(), 400);
  assert.equal((await page.request.post(api + "/import", { data: { bundle: { schemaVersion: 1, profiles: batch } } })).status(), 400);
  const stored = (await (await page.request.get(api)).json()).profiles;
  assert(!stored.some(p => batch.some(candidate => candidate.projectPath === p.projectPath)), "invalid import was partially saved");
  // The full UI suite can already have other synthetic profiles in its store.
  await page.route("**/api/profiles", async r => {
    const data = await (await r.fetch()).json();
    return r.fulfill({ json: { profiles: data.profiles.filter(p => p.id === profile.id) } });
  });
  await page.routeWebSocket("**/ws", () => {});
  const writes = [], runs = [];
  page.on("request", r => { if (r.url() === endpoint && r.method() === "PATCH") writes.push(r.postDataJSON()); });
  let release;
  await page.route("**/api/project/command", async r => {
    const { command } = r.request().postDataJSON(); runs.push(command);
    await new Promise(resolve => { release = resolve; });
    await r.fulfill({ json: { result: { command, stdout: "result " + runs.length, stderr: "", exitCode: 0 } } });
  });
  await page.goto(base);
  await page.locator(".project-open").press("Shift+F10");
  await page.getByRole("menuitem", { name: "Изменить", exact: true }).click();
  const form = page.locator(".profile-modal").filter({ has: page.getByText("Параметры Codex", { exact: true }) });
  await form.getByText("Параметры Codex", { exact: true }).click();
  const field = form.getByRole("textbox", { name: /Быстрые команды проекта/ });
  const save = form.getByRole("button", { name: "Сохранить", exact: true });
  await field.fill(excess.join("\n")); await save.click();
  assert.equal(await field.inputValue(), excess.join("\n"));
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  assert.deepEqual(writes, []);
  await field.fill([...valid, "", "  " + valid[0] + "  "].join("\n"));
  await save.click(); await form.waitFor({ state: "detached" });
  assert.deepEqual(await read(), valid);
  const open = async () => {
    await page.keyboard.press("Control+k"); await page.getByPlaceholder("Что сделать?").fill("Команды проекта");
    await page.locator(".command-item:not(:disabled)").filter({ has: page.getByText("Команды проекта", { exact: true }) }).click();
  };
  const panel = page.getByRole("dialog", { name: "Команды проекта", exact: true });
  for (const [i, button] of [valid[19], "Запустить"].entries()) {
    await open();
    const requested = page.waitForRequest("**/api/project/command");
    await panel.getByRole("button", { name: button, exact: true }).click(); await requested;
    await panel.getByRole("button", { name: "Выполняется…" }).waitFor();
    assert(await panel.evaluate(el => el.contains(document.activeElement)), "launch lost focus");
    await page.keyboard.press("Enter");
    release();
    await panel.getByText("result " + (i + 1), { exact: true }).waitFor();
    await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  }
  assert.deepEqual(runs, [valid[19], valid[19]]);
}
