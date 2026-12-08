import assert from "node:assert/strict";
import { paint } from "./test-control-states.mjs";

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

export async function testProjectCommandOutput(page, base, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 430, height: 310 }); // 860×620 at 200%.
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const profile = { id: "command-output", name: "Команда QA", mode: "local", projectPath: "/fixture/command-output" };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "system", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  const starts = [], traffic = [];
  const first = "S235_STDOUT_START", last = "S235_STDERR_END", exitCode = 23;
  await page.route("**/api/project/command", async route => {
    const { command, profileId } = route.request().postDataJSON();
    starts.push([profileId, command]);
    const stdout = [first, ...Array.from({ length: 49 }, (_, i) => `QA row ${i + 2}`)].join("\n");
    await route.fulfill({ json: { result: { command, stdout, stderr: last, exitCode } } });
  });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    traffic.push(request.type);
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
  }));

  await page.goto(base); await page.locator(".project-open").click();
  await page.getByRole("button", { name: `${profile.name}. Подключено`, exact: true }).waitFor();
  const editor = page.locator(".composer textarea"), draft = "Черновик перед чтением команды";
  await editor.fill(draft); await editor.press("ArrowLeft");
  const caret = await editor.evaluate(el => el.selectionStart);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Команды", exact: true });
  await palette.getByPlaceholder("Что сделать?").fill("Команды проекта");
  await palette.getByRole("button", { name: /Команды проекта/ }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Команды проекта", exact: true });
  const modal = dialog.locator(".command-runner-panel"), summary = modal.locator(".command-result > div");
  const launch = dialog.getByRole("button", { name: "Запустить", exact: true });
  const output = modal.locator(".command-result pre"), command = "fixture-s235-output";
  await dialog.getByRole("textbox", { name: "Команда" }).fill(command);
  await launch.press("Enter");
  await output.waitFor();
  assert.equal(await summary.locator("code").textContent(), command);
  assert.equal(await summary.locator("strong").textContent(), String(exitCode));

  const contrast = async () => {
    const colors = [];
    for (const item of await summary.locator("span, code, strong").all()) colors.push((await item.evaluate(paint)).contrast);
    return Math.min(...colors);
  };
  await page.keyboard.press("Tab");
  const hasFocus = await output.evaluate(el => el === document.activeElement);
  const darkContrast = await contrast();
  if (!hasFocus || darkContrast < 4.5) {
    await output.scrollIntoViewIfNeeded();
    await capture?.(modal, "s235-command-output-before");
  }
  assert(hasFocus && darkContrast >= 4.5,
    `Command output must take focus; summary contrast must be at least 4.5:1 (focus: ${hasFocus}, dark contrast: ${darkContrast.toFixed(2)}:1)`);
  assert(await dialog.getByRole("region", { name: "Вывод команды", exact: true }).evaluate(el => el === document.activeElement));
  assert((await output.evaluate(paint)).focusRing, "Keyboard scrolling needs a visible focus ring");

  const state = () => output.evaluate(el => ({ inner: el.scrollTop, outer: el.closest(".command-runner-panel").scrollTop }));
  const readable = label => output.evaluate((el, marker) => {
    const node = el.firstChild, offset = node.textContent.indexOf(marker), range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + marker.length);
    const text = range.getBoundingClientRect();
    return [el, el.closest(".command-runner-panel")].every(box => {
      const { top } = box.getBoundingClientRect(), start = top + box.clientTop;
      return text.top >= start - 1 && text.bottom <= start + box.clientHeight + 1;
    });
  }, label);
  const initial = await state();
  assert.equal(initial.inner, 0);
  assert(await readable(first));
  await page.keyboard.press("PageDown");
  await page.waitForFunction(() => document.querySelector(".command-result pre").scrollTop > 0);
  await page.keyboard.press("End");
  await page.waitForFunction(() => {
    const el = document.querySelector(".command-result pre");
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
  });
  assert.equal((await state()).outer, initial.outer, "PageDown and End must scroll the output rather than the whole dialog");
  assert(await readable(last));
  await capture?.(modal, "s235-command-output-keyboard-fixed");
  await page.keyboard.press("Home");
  await page.waitForFunction(() => document.querySelector(".command-result pre").scrollTop === 0);
  assert.equal((await state()).outer, initial.outer);
  assert(await readable(first));

  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.locator(".app-portal.theme-light .command-result").waitFor();
  assert((await contrast()) >= 4.5, "The command summary must also be readable in light mode");
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert(await editor.evaluate(el => el === document.activeElement));
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await editor.evaluate(el => el.selectionStart), caret);
  assert.deepEqual(starts, [[profile.id, command]]);
  assert(!traffic.includes("sendMessage"));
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
