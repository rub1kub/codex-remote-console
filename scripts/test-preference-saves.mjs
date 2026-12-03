import assert from "node:assert/strict";

export async function testHistoryLimit(page, url) {
  const writes = [];
  const isWrite = req => req.url().endsWith("/api/preferences") && req.method() === "PATCH";
  page.on("request", req => { if (isWrite(req)) writes.push(req.postDataJSON()); });
  const limit = page.getByRole("spinbutton", { name: "Лимит истории", exact: true });
  const open = async () => {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await page.getByRole("button", { name: "Поведение", exact: true }).click();
  };
  await page.goto(url); await open();
  await limit.fill("");
  await limit.pressSequentially("120", { delay: 100 });
  assert.equal(await limit.inputValue(), "120");
  assert.deepEqual(writes, [], "partial numbers must not be sent while typing");
  async function commit(key, expected) {
    const saved = page.waitForResponse(res => isWrite(res.request()));
    await limit.press(key);
    assert.equal((await (await saved).json()).preferences.historyLimit, expected);
  }
  await commit("Tab", 120);
  for (const invalid of ["", "9", "301", "12.5"]) {
    await limit.fill(invalid); await limit.press("Tab");
    assert.equal(await limit.getAttribute("aria-invalid"), "true");
    assert.equal(await limit.inputValue(), invalid);
  }
  assert.deepEqual(writes, [{ historyLimit: 120 }]);
  await limit.fill("10"); await commit("Enter", 10); await limit.press("Tab");
  await limit.fill("300"); await commit("Tab", 300);
  await page.reload(); await open();
  assert.equal(await limit.inputValue(), "300");
  assert.deepEqual(writes, [120, 10, 300].map(historyLimit => ({ historyLimit })));
}

export async function testPreferenceSaves(page, url) {
  let saved = { theme: "light", compactMode: false, animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false };
  const pending = [], writes = [];
  await page.route("**/api/preferences", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { preferences: saved } });
    writes.push(route.request().postDataJSON());
    pending.push(route);
  });
  const dialog = page.getByRole("dialog", { name: "Настройки" });
  const dark = dialog.getByRole("button", { name: "Темная", exact: true });
  const compact = dialog.getByRole("checkbox", { name: "Компактный режим" });
  async function open() {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await dialog.getByRole("button", { name: "Внешний вид", exact: true }).click();
  }
  const next = async () => {
    const deadline = Date.now() + 3000;
    while (!pending.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert(pending.length, "missing preference write");
    return pending.shift();
  };
  const accept = async () => {
    const route = await next();
    saved = { ...saved, ...route.request().postDataJSON() };
    await route.fulfill({ json: { preferences: saved } });
  };
  await page.goto(url); await open();
  await dark.click();
  await (await next()).fulfill({ status: 403, json: { error: "Запись отклонена" } });
  await dialog.getByRole("alert").getByText(/Запись отклонена/).waitFor();
  assert(await page.locator(".app-shell.theme-light").isVisible());
  await dialog.getByRole("button", { name: "Повторить", exact: true }).click();
  await compact.check();
  assert(await compact.isChecked()); assert(await page.locator(".app-shell.theme-dark").isVisible());
  assert.deepEqual(writes, [{ theme: "dark" }, { theme: "dark" }]);
  await accept(); // The first snapshot still says compactMode=false.
  const later = await next();
  assert(await compact.isChecked(), "older response erased the newer compact-mode edit");
  assert.deepEqual(later.request().postDataJSON(), { compactMode: true });
  saved = { ...saved, compactMode: true };
  await later.fulfill({ json: { preferences: saved } });
  await page.reload(); await open();
  assert(await compact.isChecked()); assert(await page.locator(".app-shell.theme-dark").isVisible());
}
