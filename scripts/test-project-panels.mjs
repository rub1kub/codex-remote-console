import assert from "node:assert/strict";

async function openPanel(page, label) {
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill(label);
  await page.locator(".command-item").filter({ has: page.getByText(label, { exact: true }) }).click();
}

// Only intercepted requests: these markers are never passed to a shell.
export async function testProjectCommandPanel(page) {
  const label = "Команды проекта";
  const panel = page.getByRole("dialog", { name: label, exact: true });
  const field = panel.getByRole("textbox", { name: "Команда" });
  const launch = panel.getByRole("button", { name: "Запустить", exact: true });
  const open = () => openPanel(page, label);
  let releaseA;
  const pendingA = new Promise(resolve => { releaseA = resolve; });
  const starts = [];
  await page.route("**/api/project/command", async route => {
    const { profileId, command } = route.request().postDataJSON();
    starts.push([profileId, command]);
    if (profileId === "Alpha") await pendingA;
    await route.fulfill({ json: { result: { command, stdout: "result " + profileId, stderr: "", exitCode: 0 } } });
  });
  await open(); await field.fill("run-A"); await launch.click();
  await panel.getByRole("button", { name: "Закрыть команды проекта" }).click();
  await open();
  assert.equal(await field.inputValue(), "run-A");
  assert(await panel.getByRole("button", { name: "Выполняется…" }).isDisabled());
  assert(await panel.getByRole("button", { name: "git status --short", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  await page.locator(".project-row").filter({ hasText: "Beta" }).click();
  await open(); await field.fill("run-B"); await launch.click();
  await panel.getByText("result Beta", { exact: true }).waitFor();
  const doneA = page.waitForResponse(r => r.url().endsWith("/api/project/command") && r.request().postDataJSON().profileId === "Alpha");
  releaseA(); await doneA;
  await field.fill("future command");
  assert.equal(await panel.locator(".command-result pre").innerText(), "result Beta");
  assert.equal(await panel.locator(".command-result code").innerText(), "run-B");
  await page.keyboard.press("Escape");
  await page.locator(".project-row").filter({ hasText: "Alpha" }).click();
  await open(); await panel.getByText("result Alpha", { exact: true }).waitFor();
  assert.equal(await field.inputValue(), "run-A");
  assert.deepEqual(starts, [["Alpha", "run-A"], ["Beta", "run-B"]]);
  await page.keyboard.press("Escape");
}

export async function testProjectInspectionPanels(page, { take, emit, requests }) {
  // Deliberately deliver a response even after abort, as if body parsing
  // finished after dismissal. Every inspection is intercepted in this page.
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    window.fixtureInspections = {};
    window.fetch = (url, init) => {
      if (!["/api/project/health", "/api/project/diff", "/api/codex/mcp"].includes(url)) return fetch(url, init);
      const key = JSON.parse(init.body).profileId + url;
      return new Promise(resolve => { window.fixtureInspections[key] = { signal: init.signal, resolve }; });
    };
  });
  const reply = async (key, body, status = 200) => {
    await page.waitForFunction(k => !!window.fixtureInspections[k], key);
    return page.evaluate(async ({ key, body, status }) => {
      const req = window.fixtureInspections[key];
      delete window.fixtureInspections[key];
      req.resolve(new Response(JSON.stringify(body), { status }));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return req.signal?.aborted || false;
    }, { key, body, status });
  };
  await openPanel(page, "Проверить проект"); await page.keyboard.press("Escape");
  await openPanel(page, "Изменения");
  await page.getByRole("button", { name: "Закрыть изменения" }).click();
  await page.locator(".project-row").filter({ hasText: "Beta" }).click();
  await openPanel(page, "Изменения");
  await reply("Beta/api/project/diff", { diff: { status: "B-status", diff: "+B-only", command: "fixture", exitCode: 0 } });
  const diff = page.getByRole("dialog", { name: "Изменения", exact: true });
  await diff.getByText("+B-only").waitFor();
  assert(await reply("Alpha/api/project/health", { health: { diagnostics: [], availableChecks: [], scripts: [], sections: [] } }));
  assert.equal(await page.getByRole("dialog", { name: "Проверка проекта" }).count(), 0, "late health response reopened dismissed dialog");
  assert(await reply("Alpha/api/project/diff", { error: "ошибка проекта А" }, 409));
  assert(await diff.getByText("+B-only").isVisible());
  assert.equal(await diff.getByText("ошибка проекта А").count(), 0);
  await page.keyboard.press("Escape");

  const mcp = page.getByRole("dialog", { name: "MCP серверы", exact: true });
  const list = name => ({ mcp: { servers: name ? [{ name, raw: name }] : [], raw: "", exitCode: 0 } });
  const details = (viewId, name) => emit({ type: "mcpServerStatus", viewId,
    result: { data: [{ name, authStatus: "unsupported", tools: {}, resources: [], resourceTemplates: [] }] } });
  await openPanel(page, "MCP серверы"); await page.keyboard.press("Escape");
  await page.locator(".project-row").filter({ hasText: "Alpha" }).click();
  assert(await reply("Beta/api/codex/mcp", list("obsolete HTTP")));
  assert.equal(await mcp.count(), 0);
  assert(!requests.some(r => r.type === "mcpServerStatus"), "closed MCP panel sent a native status request");
  await openPanel(page, "MCP серверы"); await reply("Alpha/api/codex/mcp", list("HTTP-A"));
  const first = await take("mcpServerStatus");
  await mcp.getByRole("button", { name: "Обновить" }).click();
  await reply("Alpha/api/codex/mcp", list(""));
  const refresh = await take("mcpServerStatus");
  assert(Number.isInteger(first.viewId) && first.viewId !== refresh.viewId);
  await mcp.getByText("Читаю статус MCP…").waitFor();
  details(refresh.viewId, "WS-current"); await mcp.getByText("WS-current", { exact: true }).waitFor();
  details(first.viewId, "WS-obsolete");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await mcp.getByText("WS-obsolete", { exact: true }).count(), 0);
  assert(await mcp.getByText("WS-current", { exact: true }).isVisible());
  await page.keyboard.press("Escape");
}
