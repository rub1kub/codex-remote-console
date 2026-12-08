import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testMcpRuntimeStatus(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "mcp-fixture", name: "Проверка MCP", mode: "local", projectPath: "/fixture/mcp" };
  const name = "fixture-local";
  const configured = [{ name, raw: name, status: "enabled" }];
  const requests = new EventEmitter();
  let emit, servers = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/codex/mcp", r => r.fulfill({ json: { mcp: { servers, raw: "", exitCode: 0 } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
      if (q.type === "mcpServerStatus") requests.emit("status", q.viewId);
    });
  });
  const dialog = page.getByRole("dialog", { name: "MCP серверы", exact: true });
  const refresh = dialog.getByRole("button", { name: "Обновить", exact: true });
  const noServers = dialog.getByText("MCP серверы не настроены.", { exact: true });
  const failure = dialog.getByRole("status").filter({ hasText: "Не удалось проверить текущее состояние MCP" });
  const auth = dialog.getByText(/OAuth.*1 инструментов.*v1\.2\.0/);
  const disabledNative = id => emit({ type: "mcpServerStatus", viewId: id, result: null, error: "fixture runtime unavailable" });
  const turn = async action => {
    const pending = once(requests, "status", { signal: AbortSignal.timeout(4500) });
    await action();
    return (await pending)[0];
  };
  const painted = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.goto(base); await page.locator(".project-open").click();
  await page.getByRole("button", { name: "Проверка MCP. Подключено", exact: true }).waitFor();
  const empty = await turn(async () => {
    await page.getByRole("button", { name: "Команды", exact: true }).click();
    await page.getByPlaceholder("Что сделать?").fill("MCP серверы");
    await page.locator(".command-item").getByText("MCP серверы", { exact: true }).click();
  });
  emit({ type: "mcpServerStatus", viewId: empty, result: { data: [] } });
  await noServers.waitFor(); assert.equal(await failure.count(), 0);

  servers = configured;
  const failed = await turn(() => refresh.click());
  disabledNative(failed); await painted();
  assert(await failure.isVisible(), "enabled from CLI hides the unavailable runtime status");
  assert(await dialog.getByText(name, { exact: true }).isVisible());
  assert(await dialog.getByText("enabled", { exact: true }).isVisible());
  assert.equal(await auth.count(), 0);

  const recovered = await turn(() => refresh.click());
  emit({ type: "mcpServerStatus", viewId: recovered, result: { data: [{
    name, authStatus: "oAuth", tools: { sample: {} }, resources: [], resourceTemplates: [], serverInfo: { version: "1.2.0" },
  }] } });
  await auth.waitFor(); assert.equal(await failure.count(), 0);
  disabledNative(failed); await painted();
  assert(await auth.isVisible()); assert.equal(await failure.count(), 0);

  disabledNative(await turn(() => refresh.click()));
  await failure.waitFor(); assert.equal(await auth.count(), 0);
  assert(await dialog.getByText(name, { exact: true }).isVisible());
  servers = [];
  disabledNative(await turn(() => refresh.click()));
  await failure.waitFor();
  await dialog.getByText("В списке Codex CLI нет MCP-серверов.", { exact: true }).waitFor();
  assert.equal(await noServers.count(), 0);

  await page.setViewportSize({ width: 574, height: 414 });
  const prefix = "qa-documentation-review-preview-validation-for-synthetic-fixture-sidecar-";
  const cliOnly = prefix + "cli-only", runtimeOnly = prefix + "runtime-only";
  servers = [{ name: cliOnly, raw: cliOnly, status: "enabled" }];
  const delayed = await turn(() => refresh.click());
  const rows = dialog.locator(".mcp-row");
  const cliRow = rows.filter({ hasText: cliOnly });
  const cliLogin = cliRow.getByRole("button", { name: /^Войти/ });
  await cliLogin.focus();
  emit({ type: "mcpServerStatus", viewId: delayed, result: { data: [{
    name: runtimeOnly, authStatus: "oAuth", tools: { sample: {} }, resources: [], resourceTemplates: [],
    serverInfo: { version: "1.2.0" },
  }] } });
  await dialog.getByText(runtimeOnly, { exact: true }).waitFor();
  const namesFit = await rows.locator("strong").evaluateAll(elements => elements.length === 2 && elements.every(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const box = el.getBoundingClientRect();
    return [...text.getClientRects()].every(line => line.left >= box.left - 1 && line.right <= box.right + 1);
  }));
  await capture?.(dialog, namesFit ? "mcp-long-names-visible" : "mcp-long-names-clipped");
  assert(namesFit, "CLI-only and runtime-only MCP names are clipped until they look the same");
  assert(await cliLogin.evaluate(el => el === document.activeElement), "the delayed runtime result moved focus");
  const runtimeRow = rows.filter({ hasText: runtimeOnly });
  for (const [row, label] of [[cliRow, `Удалить ${cliOnly}`], [runtimeRow, `Войти в ${runtimeOnly}`], [runtimeRow, `Удалить ${runtimeOnly}`]]) {
    await page.keyboard.press("Tab");
    assert(await row.getByRole("button", { name: label, exact: true }).evaluate(el => el === document.activeElement));
  }
}
