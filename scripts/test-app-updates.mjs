import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testAppUpdates(page, base) {
  page.setDefaultTimeout(5000);
  const requests = [], signals = new EventEmitter(), external = [];
  let prefs = { appUpdateChannel: "stable", autoCheckUpdates: false, autoCheckAppUpdates: false };
  let heldSave;
  await page.route(/^https:\/\//, r => { external.push(r.request().url()); return r.abort(); });
  await page.route("**/api/preferences", r => {
    if (r.request().method() === "PATCH") {
      prefs = { ...prefs, ...r.request().postDataJSON() };
      if (prefs.appUpdateChannel === "preview" && !heldSave) { heldSave = r; return; }
    }
    return r.fulfill({ json: { preferences: prefs } });
  });
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [] } }));
  await page.routeWebSocket("**/ws", () => {});
  await page.route("**/api/app-update*", r => { requests.push(r); signals.emit("check"); });
  let index = 0;
  async function next(channel) {
    while (!requests[index]) await once(signals, "check", { signal: AbortSignal.timeout(5000) });
    const r = requests[index++]; assert.equal(new URL(r.request().url()).searchParams.get("channel"), channel);
    return r;
  }
  const update = latest => ({ current: "1.0.4", latest, updateAvailable: true, releaseUrl: "https://example.invalid/" + latest });
  const fulfill = (r, latest) => r.fulfill({ json: { update: update(latest) } });
  const dialog = page.getByRole("dialog", { name: "Настройки" });
  const open = async () => {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await dialog.getByRole("button", { name: "Приложение", exact: true }).click();
  };
  const card = dialog.locator(".settings-section").filter({ has: page.getByRole("heading", { name: "Приложение", exact: true }) });
  const channel = card.getByRole("combobox"), button = card.getByRole("button"), release = card.getByRole("link");
  await page.goto(base); await open(); assert.equal(await channel.inputValue(), "stable"); assert.equal(requests.length, 0);
  await button.press("Enter"); const stable = await next("stable");
  await button.press("Enter"); assert.equal(requests.length, 1);
  await channel.selectOption("preview"); await card.getByText("не проверено", { exact: true }).waitFor();
  // The preference PATCH has not been acknowledged: the manual check must
  // still ask the server for exactly the channel displayed in the selector.
  await button.press("Enter"); const preview = await next("preview");
  assert(heldSave); await heldSave.fulfill({ json: { preferences: prefs } });
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  await fulfill(stable, "1.0.5"); await open();
  assert.equal(await channel.inputValue(), "preview"); assert.equal(await card.getByText("1.0.5").count(), 0);
  assert.equal(await release.getAttribute("href"), "https://github.com/rub1kub/codex-remote-console/releases");
  await fulfill(preview, "1.0.6-rc.2"); await card.getByText("1.0.6-rc.2").waitFor();
  assert.equal(await release.getAttribute("href"), "https://example.invalid/1.0.6-rc.2");
  await channel.selectOption("stable"); await card.getByText("1.0.5").waitFor();
  assert.equal(await release.getAttribute("href"), "https://example.invalid/1.0.5");
  await button.press("Enter"); const semantic = await next("stable");
  await semantic.fulfill({ json: { update: { ...update("1.0.4"), error: "GitHub returned 503" } } });
  await card.getByRole("alert").getByText("GitHub returned 503").waitFor();
  assert(await card.getByText("не проверено").isVisible()); assert.equal(await release.textContent(), "Все релизы");
  assert(await button.evaluate(el => el === document.activeElement));
  // Effective CSS viewport of the minimum window at 150% zoom.
  await page.setViewportSize({ width: 573, height: 413 });
  await page.keyboard.press("Enter"); const http = await next("stable");
  const longError = "Сервис недоступен: " + "releaseIdentifier".repeat(9);
  await http.fulfill({ status: 503, json: { error: longError } });
  const alert = card.getByRole("alert");
  await alert.waitFor();
  assert.equal(await alert.textContent(), longError);
  const width = await alert.evaluate(el => {
    const pane = el.closest(".settings-body");
    const clip = pane.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(el);
    const lines = [...text.getClientRects()];
    return {
      pane: pane.clientWidth, content: pane.scrollWidth, lines: new Set(lines.map(line => line.top)).size,
      fullText: lines.every(line => line.right <= clip.left + pane.clientWidth + 1 && line.left >= clip.left - 1),
    };
  });
  await page.keyboard.press("Tab");
  assert(await release.evaluate(el => el === document.activeElement), "Tab did not reach the release link");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert(await channel.evaluate(el => el === document.activeElement), "Tab did not reach the update channel");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  assert(await button.evaluate(el => el === document.activeElement));
  await page.keyboard.press("Enter"); const retry = await next("stable"); await fulfill(retry, "1.0.7");
  await card.getByText("1.0.7").waitFor(); assert.equal(await card.getByRole("alert").count(), 0);
  assert.equal(requests.length, 5); assert.deepEqual(external, []);
  assert(width.fullText && width.content <= width.pane + 1 && width.lines > 2, JSON.stringify(width));
}
