import assert from "node:assert/strict";

export async function testThreadCalendar(page, base) {
  const profile = { id: "calendar", name: "Календарь", projectPath: "/fixture/calendar", mode: "local" };
  const ages = [0, 1, 2, 6, 7];
  const expected = ["Сегодня", "Вчера", "На этой неделе", "На этой неделе", "Ранее"];
  let threads = [], listReads = 0, chatReads = 0;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false, animations: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = obj => socket.send(JSON.stringify(obj));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") { listReads++; emit({ type: "threads", viewId: q.viewId, result: { data: threads } }); }
    if (q.type === "readThread") { chatReads++; emit({ type: "thread", viewId: q.viewId, result: { thread: threads.find(t => t.id === q.threadId) } }); }
  }));
  await page.clock.install();
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const [timezoneId, now] of [["America/New_York", "2026-03-09T00:15:00-04:00"],
      ["America/New_York", "2026-11-02T00:15:00-05:00"], ["UTC", "2026-03-09T23:59:30Z"]]) {
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId });
      await page.clock.setSystemTime(new Date(now));
      await page.goto(base);
      const timestamps = await page.evaluate(offsets => offsets.map(days => {
        const date = new Date();
        date.setDate(date.getDate() - days);
        date.setHours(days ? 23 : 0, days ? 58 : 5, 0, 0);
        return date.getTime() / 1000;
      }), ages);
      threads = ages.map((age, i) => ({ id: "day-" + age, name: "Чат " + age, updatedAt: timestamps[i],
        createdAt: timestamps[i], cwd: profile.projectPath, source: "cli", preview: "", turns: [] }));
      await page.locator(".project-open").click();
      await page.locator('[data-thread-id="day-7"]').waitFor();
      const groups = await page.locator(".thread-date-group [data-thread-id]").evaluateAll(rows =>
        rows.map(row => [row.dataset.threadId, row.closest("section").querySelector(".thread-group-label").textContent]));
      assert.deepEqual(groups, ages.map((d, i) => ["day-" + d, expected[i]]), timezoneId + " " + now);
    }
    const active = page.locator('[data-thread-id="day-0"]');
    await active.locator(".thread-main").click();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
    const editor = page.locator(".composer textarea"), draft = "Сохранить этот черновик";
    await editor.fill(draft); await editor.evaluate(el => el.setSelectionRange(3, 7));
    const before = [listReads, chatReads];
    const groups = id => page.locator(`[data-thread-id="${id}"]`).evaluate(el =>
      el.closest("section").querySelector(".thread-group-label").textContent);
    const checkDraft = async () => {
      assert.deepEqual([listReads, chatReads], before, "regrouping should not reload history");
      assert.deepEqual(await editor.evaluate(el => [el.value, el.selectionStart, el.selectionEnd, document.activeElement === el]),
        [draft, 3, 7, true]);
    };
    assert.equal(await page.evaluate(() => document.hidden), false);
    await page.clock.pauseAt(new Date("2026-03-09T23:59:58Z"));
    await page.clock.runFor(3000);
    await page.clock.resume();
    assert.equal(await page.evaluate(() => new Date().getDate()), 10, "the renderer did not cross midnight");
    assert.equal(await groups("day-0"), "Вчера", "chat date groups stayed stale across local midnight");
    assert.equal(await groups("day-6"), "Ранее");
    assert(await active.evaluate(el => el.classList.contains("active")));
    await checkDraft();
    for (const [time, event, group] of [["2026-03-11T09:00:00Z", "focus", "На этой неделе"],
      ["2026-03-16T09:00:00Z", "visibilitychange", "Ранее"]]) {
      await page.clock.setSystemTime(new Date(time));
      await page.evaluate(type => (type === "focus" ? window : document).dispatchEvent(new Event(type)), event);
      await page.locator(".thread-date-group").filter({ has: page.getByText(group, { exact: true }) })
        .locator('[data-thread-id="day-0"].active').waitFor({ timeout: 2500 });
      await checkDraft();
    }
  } finally { await cdp.detach(); }
}
