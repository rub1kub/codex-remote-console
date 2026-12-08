import assert from "node:assert/strict";

// Inspect text from a synthetic snapshot. Never run or probe the listed commands.
export async function testRuntimeProcesses(page, base, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 574, height: 414 }); // CSS space at 860×620 and 150% zoom.
  const profile = { id: "runtime-fixture", name: "Проект QA", mode: "local", projectPath: "/fixture/runtime" };
  const commandPrefix = `/fixture/qa-runner  --dataset=${"commonSyntheticDataset".repeat(10)} --variant=`;
  const first = commandPrefix + "north", second = commandPrefix + "south";
  const process = (pid, command) => ({ pid, user: "qa", cpuPercent: 1.2, memoryPercent: 2.1, elapsed: "00:21", command });
  const provider = { available: false, exitCode: null, services: [], raw: "" };
  const runtime = {
    capturedAt: "2026-01-15T12:00:00Z",
    processes: [process(4101, first), process(4202, second), ...Array.from({ length: 10 }, (_, i) => process(4900 + i, "fixture"))],
    logs: [], services: { systemctl: provider, pm2: provider, docker: provider },
  };
  const routes = {
    "/api/profiles": { profiles: [profile] },
    "/api/preferences": { preferences: { theme: "dark", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false } },
    "/api/project/git/status": { status: { branch: { head: "fixture", oid: null, upstream: null, ahead: 0, behind: 0 }, files: [] } },
    "/api/project/git/branches": { branches: [] },
  };
  for (const [path, json] of Object.entries(routes)) await page.route("**" + path, r => r.fulfill({ json }));
  const runtimePath = "/api/project/runtime";
  const pendingRuntime = new Map();
  let runtimeRequests = 0;
  await page.route("**" + runtimePath, async route => {
    const pending = pendingRuntime.get(++runtimeRequests);
    return route.fulfill(pending ? await pending : { json: { runtime } });
  });
  const sent = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    sent.push(request.type);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  await page.getByRole("button", { name: `${profile.name}. Подключено`, exact: true }).waitFor();
  const editor = page.locator(".composer textarea"), draft = "Неотправленный черновик";
  await editor.fill(draft);
  await page.keyboard.press("Control+Shift+g");
  const serverTab = page.getByRole("tab", { name: "Сервер", exact: true });
  const gitTab = page.getByRole("tab", { name: "Git", exact: true });
  await serverTab.click();
  const panel = page.getByRole("tabpanel", { name: "Сервер", exact: true });
  const tableScroll = panel.locator(".project-workbench-table-scroll");
  const refresh = panel.getByRole("button", { name: "Обновить состояние сервера" });
  await tableScroll.waitFor();
  await refresh.focus();
  await page.keyboard.press("Tab");
  const metrics = await tableScroll.evaluate(el => {
    const commands = [...el.querySelectorAll("tbody tr")].slice(0, 2).map(row => row.querySelector("td:last-child code"));
    return {
      keyboard: document.activeElement === el,
      fits: el.scrollWidth <= el.clientWidth + 1,
      readable: commands.every(code => {
        const range = document.createRange(), cell = code.closest("td").getBoundingClientRect();
        range.selectNodeContents(code);
        const lines = [...range.getClientRects()];
        return lines.length > 1 && lines.every(line => line.left >= cell.left - 1 && line.right <= cell.right + 1);
      }),
    };
  });
  await capture?.(tableScroll, metrics.readable ? "s177-processes-full" : "s177-processes-clipped");
  assert.deepEqual(metrics, { keyboard: true, fits: true, readable: true }, "process commands are clipped or skipped by Tab");
  const region = panel.getByRole("region", { name: "Процессы", exact: true });
  const lines = region.getByRole("row");
  assert.deepEqual(await lines.first().getByRole("columnheader").allTextContents(), ["PID", "CPU", "RAM", "Время", "Команда"]);
  for (const [index, pid, command] of [[1, "4101", first], [2, "4202", second]]) {
    const row = lines.nth(index);
    assert.equal(await row.getByRole("rowheader").locator("code").textContent(), pid);
    assert.equal(await row.locator("td:last-child code").textContent(), command);
  }
  await page.keyboard.press("PageDown");
  await page.waitForFunction(() => document.activeElement?.classList.contains("project-workbench-table-scroll") && document.activeElement.scrollTop > 0);
  await page.keyboard.press("Shift+Tab");
  const focusVisible = locator => locator.evaluate(el => el === document.activeElement && el.matches(":focus-visible"));
  assert(await focusVisible(refresh));

  async function heldRefresh(response, whileWaiting) {
    const requestNumber = runtimeRequests + 1;
    let respond;
    pendingRuntime.set(requestNumber, new Promise(resolve => { respond = resolve; }));
    const reply = page.waitForResponse(r => new URL(r.url()).pathname === runtimePath);
    try {
      await page.keyboard.press("Enter");
      await panel.locator('.icon-button:is([aria-disabled="true"], [disabled])').waitFor();
      await whileWaiting();
    } finally {
      respond(response);
      assert.equal((await reply).status(), response.status ?? 200);
      pendingRuntime.delete(requestNumber);
    }
  }

  const error = "Не удалось обновить состояние сервера (синтетический отказ).";
  const feedback = page.getByText(error, { exact: true });
  const previousStamp = await panel.locator(".project-workbench-section-title span").textContent();
  const drawer = page.locator(".project-workbench");
  await heldRefresh({ status: 503, json: { error } }, async () => {
    const focused = await focusVisible(refresh);
    await capture?.(drawer, `s232-runtime-refresh-focus-${focused ? "fixed" : "before"}`);
    assert(focused, "Starting a runtime refresh moves focus off Refresh");
    await page.keyboard.press("Enter");
    await gitTab.click();
  });
  const gitPanel = page.getByRole("tabpanel", { name: "Git", exact: true });
  await gitPanel.getByText("fixture", { exact: true }).waitFor();
  assert(await gitTab.evaluate(el => el === document.activeElement));
  assert.equal(await feedback.count(), 0, "A runtime error must not appear on the Git tab");
  await serverTab.click();
  await feedback.waitFor();
  assert(await region.getByRole("rowheader").filter({ hasText: "4101" }).isVisible());
  const timestamp = panel.locator(".project-workbench-section-title span");
  assert.equal(await timestamp.textContent(), previousStamp);
  assert(await timestamp.evaluate(el => el.getBoundingClientRect().top >=
    el.previousElementSibling.getBoundingClientRect().bottom - 1), "The snapshot time must sit below the title");
  assert.equal(runtimeRequests, 2, "Duplicate Enter or changing tabs must not repeat the runtime request");

  await page.keyboard.press("Tab");
  assert(await focusVisible(refresh));
  const updated = { ...runtime, capturedAt: "2026-01-15T12:15:00Z", processes: [process(7203, "qa-snapshot-updated")] };
  await heldRefresh({ json: { runtime: updated } }, async () => {
    assert(await focusVisible(refresh), "Retry must keep keyboard focus while the new snapshot is pending");
    await page.keyboard.press("Enter");
  });
  await region.getByRole("rowheader").filter({ hasText: "7203" }).waitFor();
  assert.notEqual(await timestamp.textContent(), previousStamp);
  assert.equal(runtimeRequests, 3);
  assert.equal(await feedback.count(), 0);
  assert(await focusVisible(refresh), "A completed runtime refresh must keep keyboard focus");
  await page.keyboard.press("Tab");
  assert(await focusVisible(tableScroll), "Tab must continue to the process table after refresh");
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert(!sent.includes("sendMessage"));
}

export async function testRuntimeLogs(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "log-fixture", name: "Логи QA", mode: "local", projectPath: "/fixture/logs" };
  const prefix = "logs/customer-notification-pipeline-with-a-long-common-directory/";
  const north = `${prefix}north/service.log`, south = `${prefix}south/service.log`;
  const firstAt = "2026-12-07T10:00:00.000Z", secondAt = "2026-12-08T11:20:00.000Z";
  const file = (path, kb, iso) => ({ path, size: kb * 1024, modifiedAt: Date.parse(iso) / 1000 });
  const provider = { available: false, exitCode: null, services: [], raw: "" };
  let requests = 0;
  const routes = {
    "/api/profiles": { profiles: [profile] },
    "/api/preferences": { preferences: { theme: "dark", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false } },
    "/api/project/git/status": { status: { branch: { head: "fixture", oid: null, upstream: null, ahead: 0, behind: 0 }, files: [] } },
    "/api/project/git/branches": { branches: [] },
  };
  for (const [path, json] of Object.entries(routes)) await page.route("**" + path, r => r.fulfill({ json }));
  await page.route("**/api/project/runtime", route => route.fulfill({ json: { runtime: {
    capturedAt: "2026-12-08T12:00:00Z",
    processes: [], services: { systemctl: provider, pm2: provider, docker: provider },
    logs: ++requests === 1 ? [file(north, 2, firstAt), file(south, 24, secondAt)] :
      [file(south, 27, secondAt), file(north, 3, firstAt)],
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
  }));
  await page.setViewportSize({ width: 860, height: 620 });
  await page.goto(base);
  await page.locator(".project-open").click();
  await page.getByRole("button", { name: `${profile.name}. Подключено`, exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+g");
  await page.getByRole("tab", { name: "Сервер", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Сервер", exact: true });
  const list = panel.locator(".project-workbench-log-list"), rows = list.locator(".project-workbench-log-row");
  const rowOf = path => rows.filter({ has: page.getByText(path, { exact: true }) });
  const refresh = panel.getByRole("button", { name: "Обновить состояние сервера" });
  async function checkFile(path, kb, iso) {
    const row = rowOf(path);
    await row.waitFor();
    assert.equal(await row.locator("small").textContent(), `${kb} КБ`);
    assert.equal(await row.locator("time").getAttribute("datetime"), iso);
    assert.equal(await row.getByText(path, { exact: true }).getAttribute("title"), path);
  }
  await checkFile(north, 2, firstAt);
  await checkFile(south, 24, secondAt);
  assert.equal(await panel.getByRole("list", { name: "Логи", exact: true }).getByRole("listitem").count(), 2);
  const issues = [];
  for (const scale of [100, 200]) {
    await page.setViewportSize({ width: 860 * 100 / scale, height: 620 * 100 / scale });
    await list.scrollIntoViewIfNeeded();
    const geometry = await list.evaluate(el => {
      const body = el.closest(".project-workbench-body");
      const textRects = node => {
        const range = document.createRange(); range.selectNodeContents(node);
        return [...range.getClientRects()];
      };
      const overlap = (a, b) => a.right > b.left + 1 && b.right > a.left + 1 &&
        a.bottom > b.top + 1 && b.bottom > a.top + 1;
      return {
        fits: body.scrollWidth <= body.clientWidth + 1,
        rows: [...el.children].map(row => {
          const icon = row.querySelector("svg").getBoundingClientRect();
          const path = textRects(row.querySelector("[title]"));
          const size = textRects(row.querySelector("small"));
          const date = textRects(row.querySelector("time"));
          const bounds = row.getBoundingClientRect();
          return {
            pathClear: path.every(rect => !overlap(icon, rect)),
            metaClear: !size.some(rect => date.some(other => overlap(rect, other))),
            sizeTogether: size.length === 1,
            dateTogether: date.length === 1,
            allWithinRow: [icon, ...path, ...size, ...date].every(rect => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1),
          };
        }),
      };
    });
    const problems = !geometry.fits || geometry.rows.length !== 2 || geometry.rows.some(row => Object.values(row).some(value => !value));
    if (problems) issues.push(`${scale}%: ${JSON.stringify(geometry)}`);
    if (capture) await capture(list, `s246-runtime-logs-${scale}-${problems ? "before" : "fixed"}`);
  }
  await refresh.click();
  await page.getByText("Состояние сервера обновлено.", { exact: true }).waitFor();
  await checkFile(north, 3, firstAt);
  await checkFile(south, 27, secondAt);
  assert.equal(await rows.first().getByText(south, { exact: true }).count(), 1);
  assert.equal(requests, 2);
  assert.deepEqual(issues, []);
}
