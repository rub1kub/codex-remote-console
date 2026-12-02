import assert from "node:assert/strict";

// Resolve the actual cascade, including translucent controls and color-mix().
// Reading one canvas pixel keeps this independent of CSS serialization.
export function paint(element) {
  const style = getComputedStyle(element);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const layers = [];
  for (let n = element; n; n = n.parentElement) layers.push(getComputedStyle(n).backgroundColor);
  const fill = color => { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); };
  const luminance = () => {
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, c => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  fill("white"); layers.reverse().forEach(fill);
  const bg = luminance();
  fill(style.color);
  const fg = luminance();
  return {
    contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
    fill: style.backgroundColor, ink: style.color,
    focusRing: element.matches(":focus-visible") && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2
  };
}

export async function checkControl(page, button, name, min = 4.5) {
  await page.mouse.move(1, 1);
  const check = async state => {
    const p = await button.evaluate(paint);
    assert(p.contrast >= min, `${name} ${state}: ${p.ink} on ${p.fill} = ${p.contrast.toFixed(2)}:1 (need ${min})`);
    return p;
  };
  await check("rest");
  await button.hover();
  const hover = await check("hover");
  await page.mouse.down();
  try { await check("pressed"); } finally {
    await page.mouse.move(1, 1); // Don't activate the command under test.
    await page.mouse.up();
  }
  await page.keyboard.press("Tab");
  await button.focus();
  assert((await check("keyboard")).focusRing, name + ": missing keyboard outline");
  return hover;
}

export async function testControlStates(page, url, capture) {
  let theme = "dark";
  const demo = { id: "demo", name: "Демо", mode: "local", projectPath: "/fixture", codexBin: "codex" };
  await page.routeWebSocket("**/ws", () => {});
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [demo] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    theme, animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false
  } } }));
  await page.route("**/api/directories", route => route.fulfill({ json: { listing: {
    currentPath: "/fixture", parentPath: "/", entries: [{ name: "Пример", path: "/fixture/demo" }]
  } } }));
  for (const [choice, system] of [["dark", "light"], ["light", "dark"], ["system", "dark"], ["system", "light"]]) {
    theme = choice;
    const mode = theme === "system" ? system : theme;
    await page.emulateMedia({ colorScheme: system });
    await page.goto(url);
    await page.locator(".app-shell.theme-" + mode).waitFor();
    const connect = page.getByRole("button", { name: "Подключить «Демо»" });
    await page.waitForSelector(".welcome-connect:enabled");
    const name = choice + "/" + system;
    const shell = await checkControl(page, connect, name + " connect");
    if (capture && choice === "dark") {
      await connect.blur();
      await connect.hover();
      await capture(page.locator(".messages"), "connect-hover-dark");
      console.log("Dark Connect on hover: " + shell.contrast.toFixed(2) + ":1");
    }
    const getBar = () => page.locator(".messages").evaluate(el => {
      const s = getComputedStyle(el);
      return [s.scrollbarWidth, s.scrollbarColor, s.scrollbarGutter, s.colorScheme];
    });
    const [width, colors, gutter, scheme] = await getBar();
    assert.equal(scheme, mode); assert.equal(width, "thin"); assert.equal(gutter, "stable");
    assert.notEqual(colors, "auto");
    await page.emulateMedia({ forcedColors: "active", colorScheme: system });
    assert.deepEqual((await getBar()).slice(0, 2), ["auto", "auto"]);
    await page.emulateMedia({ forcedColors: "none", contrast: "more", colorScheme: system });
    assert.deepEqual((await getBar()).slice(0, 2), ["auto", "auto"]);
    await page.emulateMedia({ contrast: "no-preference", colorScheme: system });

    // Explicit and system themes resolve to the same portal; exercise each
    // control family in both palettes, without running any project command.
    if (choice === "system") continue;
    const add = page.getByTitle("Добавить проект");
    await checkControl(page, add, name + " sidebar add", 3);
    await add.click();
    const modal = page.locator(".profile-modal");
    await modal.getByLabel("Где работать").selectOption("local");
    const chooseFolder = modal.getByRole("button", { name: "Выбрать папку", exact: true });
    const dialog = await checkControl(page, chooseFolder, name + " dialog secondary");
    assert.deepEqual([dialog.fill, dialog.ink], [shell.fill, shell.ink], name + " shell/portal palette");
    await checkControl(page, modal.locator(".icon-button").first(), name + " close", 3);
    await checkControl(page, modal.getByRole("button", { name: "~", exact: true }), name + " shortcut");
    const up = modal.getByTitle("На уровень выше");
    assert(await up.isDisabled());
    const disabled = await up.evaluate(paint); await up.hover();
    assert.equal((await up.evaluate(paint)).fill, disabled.fill, name + " disabled hover");
    await chooseFolder.click();
    await checkControl(page, up, name + " directory back", 3);
    await checkControl(page, modal.getByRole("button", { name: "Пример" }), name + " folder");
    await checkControl(page, modal.getByRole("button", { name: "Сохранить" }), name + " primary");
    await modal.locator(".icon-button").first().click();
    await page.getByRole("button", { name: "Демо. Не подключено" }).click({ button: "right" });
    const remove = page.getByRole("menuitem", { name: "Удалить" });
    await remove.hover();
    assert((await remove.evaluate(paint)).contrast >= 4.5, name + " delete menu hover");
    await remove.click();
    const confirm = page.locator(".confirm-modal");
    await checkControl(page, confirm.getByRole("button", { name: "Удалить" }), name + " destructive");
    await confirm.getByRole("button", { name: "Отмена" }).click();
  }
}
