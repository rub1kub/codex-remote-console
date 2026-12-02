import assert from "node:assert/strict";

export async function testSidebarWidth(page, url) {
  await page.setViewportSize({ width: 1120, height: 700 });
  let compactMode = false;
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    compactMode, animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false
  } } }));
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [] } }));
  await page.routeWebSocket("**/ws", () => {});
  const pane = page.locator("#project-sidebar");
  const separator = page.getByRole("separator", { name: "Изменить ширину боковой панели" });
  const assertWidth = async expected => {
    await page.waitForFunction(value => {
      const pane = document.querySelector("#project-sidebar");
      return pane && Math.round(pane.getBoundingClientRect().width) === value &&
        Number(pane.querySelector('[role="separator"]').getAttribute("aria-valuenow")) === value;
    }, expected, { timeout: 3000 });
  };
  await page.goto(url);
  const toggle = page.locator(".titlebar-sidebar-toggle");
  await toggle.focus(); await page.keyboard.press("Tab");
  assert(await separator.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
  const initial = Math.round((await pane.boundingBox()).width);
  await assertWidth(initial);
  await page.keyboard.press("Enter"); await assertWidth(58);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Enter"); await assertWidth(initial);
  await page.keyboard.press("ArrowRight"); await assertWidth(initial + 10);
  await page.keyboard.press("ArrowLeft"); await assertWidth(initial);
  await page.keyboard.press("End"); await assertWidth(340);
  await page.keyboard.press("ArrowRight"); await assertWidth(340);
  await page.keyboard.press("Home"); await assertWidth(58);
  await page.keyboard.press("Enter"); await assertWidth(340);
  await page.reload(); await assertWidth(340);
  await separator.focus(); await page.keyboard.press("Home"); await assertWidth(58);
  await page.keyboard.press("ArrowRight"); await assertWidth(240);
  await page.keyboard.press("ArrowLeft"); await assertWidth(58);
  assert(await separator.evaluate(el => el === document.activeElement));
  // Pointer reset and keyboard control share a persisted width, even if the
  // chosen width equals the large-screen default on a narrower viewport.
  await page.keyboard.press("End"); await assertWidth(340);
  await separator.dblclick(); await assertWidth(282);
  compactMode = true;
  await page.reload(); await assertWidth(282);
  await separator.focus(); await page.keyboard.press("Enter"); await assertWidth(58);
  await page.keyboard.press("Enter"); await assertWidth(282);
  await page.setViewportSize({ width: 860, height: 620 });
  assert(await separator.isHidden());
  await toggle.focus(); await page.keyboard.press("Tab");
  assert(await page.evaluate(() => !document.activeElement?.matches(".sidebar-resize-handle")));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
