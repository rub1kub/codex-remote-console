import assert from "node:assert/strict";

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
