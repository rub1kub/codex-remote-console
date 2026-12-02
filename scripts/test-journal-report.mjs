import assert from "node:assert/strict";

export async function testJournalReport(page, url) {
  const profile = { id: "journal", name: "Журнал QA", mode: "local", projectPath: "/fixture/journal" };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  let emit;
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    });
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }));
  await page.goto(url);
  await page.locator(".project-open").click();
  await page.getByRole("button", { name: profile.name + ". Подключено" }).waitFor();
  const editor = page.locator(".composer textarea");
  await editor.fill("Оставить черновик");
  const reason = "Тестовый отказ архива";
  emit({ type: "error", operation: "archiveThread", threadId: "fixture", message: reason });
  const banner = page.locator(".error-banner").filter({ hasText: reason });
  const original = banner.getByRole("alert");
  await original.waitFor();
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Журнал событий");
  await page.locator(".command-item").filter({ hasText: "Журнал событий" }).click();
  const journal = page.getByRole("dialog", { name: "Журнал", exact: true });
  const copy = loc => loc.getByRole("button", { name: "Скопировать отчёт" });
  const retry = loc => loc.getByRole("button", { name: "Повторить копирование отчёта" });
  await copy(journal).click();
  await journal.getByRole("status").getByText("Буфер недоступен").waitFor();
  // The missing API and a browser rejecting a write must both report failure.
  await page.evaluate(() => {
    window.copiedReports = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async value => {
        if (!window.allowReport) throw new DOMException("Test refusal", "NotAllowedError");
        window.copiedReports.push(value);
      }
    } });
  });
  await retry(journal).click();
  assert.equal(await original.textContent(), reason);
  await page.evaluate(() => { window.allowReport = true; });
  await retry(journal).click();
  await journal.getByRole("status").getByText("Скопировано").waitFor();
  await page.keyboard.press("Escape"); await journal.waitFor({ state: "detached" });
  assert.equal(await original.textContent(), reason); assert.equal(await editor.inputValue(), "Оставить черновик");
  await page.evaluate(() => { window.allowReport = false; });
  await copy(banner).click(); await banner.getByRole("status").getByText("Буфер недоступен").waitFor();
  await page.evaluate(() => { window.allowReport = true; });
  await retry(banner).press("Enter"); await banner.getByRole("status").getByText("Скопировано").waitFor();
  assert.equal(await original.textContent(), reason);
  const reports = await page.evaluate(() => window.copiedReports);
  assert.equal(reports.length, 2);
  for (const report of reports) {
    assert(report.split("\n").includes("error=" + reason));
    assert.equal(report.split("Codex Remote error report").length, 2);
  }
}
