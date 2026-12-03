import assert from "node:assert/strict";

export async function testSettingsExit(page, base) {
  page.setDefaultTimeout(3000);
  const profile = { id: "keys", mode: "local", name: "Черновик", projectPath: "/fixture/keys" };
  let preferences = { animations: true, autoCheckUpdates: false, autoCheckAppUpdates: false }, sends = 0;
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => {
    if (r.request().method() !== "GET") preferences = { ...preferences, ...r.request().postDataJSON() };
    return r.fulfill({ json: { preferences } });
  });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = result => socket.send(JSON.stringify(result));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    if (q.type === "sendMessage") sends++;
  }));
  await page.goto(base); await page.locator(".project-open").click();
  const draft = page.locator(".composer textarea"), settings = page.getByRole("dialog", { name: "Настройки" });
  async function open() {
    await page.keyboard.press("Control+k");
    const search = page.getByPlaceholder("Что сделать?");
    await search.fill("Настройки"); await search.press("Enter"); await settings.waitFor();
  }
  for (const [animations, reduced] of [[true, false], [true, true], [false, false]]) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await draft.fill("до|после"); await draft.evaluate(el => el.setSelectionRange(2, 2));
    await open();
    await settings.getByRole("checkbox", { name: "Анимации и живые индикаторы" }).setChecked(animations);
    if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
    // Do not wait for the exit animation: the next physical key belongs to the draft.
    await page.keyboard.press("Escape"); await page.keyboard.type("xy");
    assert.equal(await draft.inputValue(), "доxy|после", "closing settings swallowed typing");
    assert(await draft.evaluate(el => el === document.activeElement && el.selectionStart === 4));
    assert.equal(await settings.count(), 0, "dismissed dialog remains accessible");
    if (reduced || !animations) assert.equal(await page.locator(".settings-backdrop").count(), 0);
    else {
      const stale = page.locator(".settings-backdrop.closing");
      if (await stale.count()) assert(await stale.evaluate(el => el.inert));
      // Reopen while an earlier visual exit could still be pending.
      await open(); await settings.getByRole("button", { name: "Закрыть настройки" }).press("Space");
    }
  }
  assert.equal(sends, 0);
}
