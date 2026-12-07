import assert from "node:assert/strict";

export async function testJournalReport(page, url, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "journal", name: "Журнал QA", mode: "local", projectPath: "/fixture/journal" };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, theme: "dark", animations: false,
  } } }));
  let emit;
  const sends = [];
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
      if (q.type === "sendMessage") sends.push(q);
    });
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }));
  await page.goto(url);
  await page.locator(".project-open").click();
  await page.getByRole("button", { name: profile.name + ". Подключено" }).waitFor();
  const editor = page.locator(".composer textarea");
  await editor.fill("Оставить черновик");
  const reason = "Тестовый отказ архива: " + "X".repeat(198);
  const detail = "Вторая строка синтетической причины.\nТретья строка: ёж.";
  emit({ type: "error", operation: "archiveThread", threadId: "fixture", message: `${reason}\n${detail}` });
  const banner = page.locator(".error-banner").filter({ hasText: reason });
  const original = banner.getByRole("alert");
  await original.waitFor();
  const copy = loc => loc.getByRole("button", { name: "Скопировать отчёт" });
  const retry = loc => loc.getByRole("button", { name: "Повторить копирование отчёта" });
  const dismiss = banner.getByRole("button", { name: "Закрыть", exact: true });
  const bannerBox = await banner.boundingBox();
  for (const [action, label] of [[copy(banner), "report"], [dismiss, "dismiss"]]) {
    const box = await action.boundingBox();
    assert(box && box.x >= bannerBox.x && box.x + box.width <= bannerBox.x + bannerBox.width,
      `a long diagnostic clipped the ${label} button`);
  }
  const editorBox = await editor.boundingBox();
  assert(editorBox && editorBox.y + editorBox.height <= page.viewportSize().height, "a long diagnostic clipped the editor");
  await capture?.(banner, "s140-long-error-banner");
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Журнал событий");
  await page.locator(".command-item").filter({ hasText: "Журнал событий" }).click();
  const journal = page.getByRole("dialog", { name: "Журнал", exact: true });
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
    assert(report.includes(detail));
    assert.equal(report.split("Codex Remote error report").length, 2);
  }
  await dismiss.press("Enter"); await banner.waitFor({ state: "detached" });
  const nextReason = "Следующий тестовый отказ";
  emit({ type: "error", operation: "archiveThread", threadId: "fixture", message: nextReason });
  const nextBanner = page.locator(".error-banner").filter({ hasText: nextReason });
  await copy(nextBanner).press("Enter");
  await nextBanner.getByRole("status").getByText("Скопировано").waitFor();
  const nextReport = (await page.evaluate(() => window.copiedReports)).at(-1);
  assert.equal(nextReport.split("\n").find(line => line.startsWith("error=")), "error=" + nextReason);
  assert.equal(await editor.inputValue(), "Оставить черновик");
  assert.deepEqual(sends, []);
}
