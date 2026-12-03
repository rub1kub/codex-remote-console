import assert from "node:assert/strict";

export async function testLocalizedShortcuts(page, base) {
  page.setDefaultTimeout(2500);
  const profile = { id: "keys", mode: "local", name: "Проверка клавиш", projectPath: "/fixture/keys" };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false } } }));
  await page.route("**/api/project/**", r => r.fulfill({ status: 503, json: { error: "Не запрашиваем настоящий проект" } }));
  let sent = 0;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = v => socket.send(JSON.stringify(v));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    if (q.type === "sendMessage") sent++;
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  const draft = page.locator(".composer textarea"), text = "Мой черновик";
  await draft.fill(text);
  const cdp = await page.context().newCDPSession(page);
  const palette = page.getByPlaceholder("Что сделать?");
  const panels = [palette, page.getByRole("dialog", { name: "Центр задач" }), page.getByRole("dialog", { name: profile.name })];
  const chord = async (key, code, modifiers) => {
    for (const type of ["rawKeyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", { type, key, code, modifiers });
  };
  try {
    for (const modifier of [4, 2]) { // CDP Meta / Control
      for (const keys of [["k", "j", "G"], ["л", "о", "П"]]) {
        for (const [i, code] of ["KeyK", "KeyJ", "KeyG"].entries()) {
          await draft.focus(); await chord(keys[i], code, modifier | (i === 2 ? 8 : 0));
          await panels[i].waitFor().catch(cause => { throw new Error(`Missing panel: key=${keys[i]}, code=${code}, modifier=${modifier}`, { cause }); });
          if (i === 0) {
            await palette.fill("Текст поиска"); await chord("о", "KeyJ", modifier);
            assert.equal(await palette.inputValue(), "Текст поиска");
            assert.equal(await panels[1].count(), 0, "shortcut opened another panel behind the palette");
          }
          await page.keyboard.press("Escape"); await panels[i].waitFor({ state: "hidden" });
          assert.equal(await draft.inputValue(), text);
        }
      }
    }
    // Alternate Latin layout: the printed letter is authoritative, not the US position.
    await chord("k", "KeyV", 2); await palette.waitFor(); await page.keyboard.press("Escape");
    await palette.waitFor({ state: "hidden" });
    for (const init of [
      { key: "л", code: "KeyK" }, { key: "k", code: "KeyK", ctrlKey: true, altKey: true },
      { key: "k", code: "KeyK", metaKey: true, isComposing: true }, { key: "j", code: "KeyK", shiftKey: true, ctrlKey: true }
    ]) {
      assert(await draft.evaluate((el, args) => el.dispatchEvent(new KeyboardEvent("keydown", {
        ...args, bubbles: true, cancelable: true
      })), init), "typing, composition, or an unrelated chord was intercepted");
      assert.equal(await page.locator('[aria-modal="true"], .command-modal').count(), 0);
    }
    assert.equal(sent, 0);
  } finally { await cdp.detach(); }
}
