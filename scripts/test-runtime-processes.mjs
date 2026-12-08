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
    "/api/project/runtime": { runtime },
  };
  for (const [path, json] of Object.entries(routes)) await page.route("**" + path, r => r.fulfill({ json }));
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
  await page.getByRole("tab", { name: "Сервер", exact: true }).click();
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
  assert(await refresh.evaluate(el => el === document.activeElement));
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert(!sent.includes("sendMessage"));
}
