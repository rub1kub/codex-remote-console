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
    assert(report.includes("Подключено: " + profile.name), "A recent event was lost from the report");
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

export async function testJournalScroll(page, base) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 574, height: 414 }); // 860×620 at 150%.
  const profile = { id: "journal-scroll", mode: "local", name: "Длинный журнал", projectPath: "/fixture/journal" };
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  let emit;
  const sends = [];
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
      if (request.type === "sendMessage") sends.push(request.type);
    });
  });
  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea"), draft = "Черновик после журнала";
  await editor.fill(draft);
  const line = index => `Тестовое событие ${String(index).padStart(2, "0")}: проверка длинного журнала`;
  for (let index = 1; index <= 50; index++) emit({ type: "log", line: line(index) });
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Что сделать?").fill("Журнал событий");
  await page.locator(".command-item").filter({ hasText: "Журнал событий" }).press("Enter");
  const journal = page.getByRole("dialog", { name: "Журнал", exact: true });
  const list = journal.locator(".journal-list");
  const first = list.getByText(line(50), { exact: false }), last = list.getByText(line(1), { exact: false });
  await first.waitFor();
  assert.equal(await list.getByText(/^.*Тестовое событие \d+:/).count(), 50);
  assert(await list.evaluate(el => el.scrollHeight > el.clientHeight + 200), "The fixture did not overflow");
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const copy = journal.getByRole("button", { name: "Скопировать отчёт", exact: true });
  const close = journal.getByRole("button", { name: "Закрыть журнал событий", exact: true });
  await page.keyboard.press("Tab"); assert(await focused(copy));
  await page.keyboard.press("Tab"); assert(await focused(close));
  await page.keyboard.press("Tab");
  assert(await focused(list), "Tab skipped the scrollable journal");
  assert(await list.evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none"), "No visible focus on the journal");
  assert.equal(await journal.getByRole("region", { name: "Записи журнала", exact: true }).count(), 1);

  const scroll = async (key, destination) => {
    await list.evaluate(el => {
      window.journalScrollEnded = false;
      el.addEventListener("scrollend", () => { window.journalScrollEnded = true; }, { once: true });
    });
    await page.keyboard.press(key);
    await page.waitForFunction(mode => {
      const el = document.querySelector(".journal-list");
      return window.journalScrollEnded && (mode === "above-start" ? el.scrollTop > 0 : mode === "bottom"
        ? el.scrollHeight - el.clientHeight - el.scrollTop < 1 : el.scrollTop < 1);
    }, destination);
  };
  const readable = item => item.evaluate(el => {
    const listBox = el.parentElement.getBoundingClientRect(), box = el.getBoundingClientRect();
    return box.top >= listBox.top - 1 && box.bottom <= listBox.bottom + 1;
  });
  await scroll("PageDown", "above-start");
  await scroll("End", "bottom");
  assert(await readable(last), "The oldest entry is still clipped after End");
  await scroll("Home", "top");
  assert(await readable(first), "The newest entry is still clipped after Home");

  // Measure a settled reading position, separate from the keyboard's smooth scroll.
  await list.evaluate(el => {
    el.scrollTop = el.clientHeight * 2;
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
  });
  const anchor = await list.evaluate(el => {
    const clip = el.getBoundingClientRect();
    const row = [...el.querySelectorAll("code")].find(item => {
      const box = item.getBoundingClientRect();
      return box.top >= clip.top && box.bottom <= clip.bottom;
    });
    return row && { label: row.textContent, offset: row.getBoundingClientRect().top - clip.top };
  });
  assert(anchor && anchor.label.includes("Тестовое событие"), "No reading anchor in the fixture");
  for (let index = 51; index <= 53; index++) emit({ type: "log", line: line(index) });
  await list.getByText(line(53), { exact: false }).waitFor();
  const offset = await list.getByText(anchor.label, { exact: true }).evaluate(el =>
    el.getBoundingClientRect().top - el.parentElement.getBoundingClientRect().top);
  assert(Math.abs(offset - anchor.offset) <= 1, `Incoming events moved the reading anchor by ${offset - anchor.offset} px`);
  assert(await focused(list), "Incoming events changed focus");
  await scroll("Home", "top");
  for (let index = 0; index < 2; index++) emit({ type: "log", line: line(54) });
  await page.waitForFunction(text => Array.from(document.querySelectorAll(".journal-list code"))
    .filter(row => row.textContent.includes(text)).length === 2, line(54));
  const identical = list.getByText(line(54), { exact: false });
  assert(await readable(identical.first()), "New events did not appear at the top");
  assert.equal(await list.evaluate(el => el.scrollTop), 0);

  await page.keyboard.press("Tab"); assert(await focused(copy));
  await page.keyboard.press("Shift+Tab"); assert(await focused(list));
  await page.keyboard.press("Escape"); await journal.waitFor({ state: "detached" });
  assert(await focused(editor));
  await page.keyboard.insertText("!");
  assert.equal(await editor.inputValue(), draft + "!");
  assert.deepEqual(sends, []);
}
