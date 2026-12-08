import assert from "node:assert/strict";

export async function testProjectDirectoryFocus(page, base) {
  page.setDefaultTimeout(4500);
  const root = "/Каталог QA", child = root + "/Папка с пробелами";
  const listings = new Map([
    ["~", { currentPath: root, parentPath: null, entries: [{ path: child, name: "Папка с пробелами" }] }],
    [child, { currentPath: child, parentPath: root, entries: [] }],
  ]);
  listings.set(root, listings.get("~"));
  const queries = [], profileWrites = [];
  let gate = null;
  await page.route("**/api/profiles", route => {
    if (route.request().method() !== "GET") profileWrites.push(route.request().method());
    return route.fulfill({ json: { profiles: [] } });
  });
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", () => {});
  await page.route("**/api/directories", async route => {
    const request = route.request().postDataJSON();
    assert.equal(request.mode, "local");
    queries.push(request.path);
    const pending = gate;
    if (pending) { gate = null; await pending; }
    return route.fulfill({ json: { listing: listings.get(request.path) } });
  });
  const hold = () => {
    let release;
    gate = new Promise(resolve => { release = resolve; });
    return () => { gate = null; release(); };
  };
  const sentFor = path => page.waitForRequest(r => r.url().endsWith("/api/directories") && r.postDataJSON().path === path);

  await page.goto(base);
  const add = page.locator("#project-sidebar").getByRole("button", { name: "Добавить проект", exact: true });
  await add.press("Enter");
  const form = page.getByRole("dialog", { name: "Проект", exact: true });
  await form.getByLabel("Где работать").selectOption("local");
  const name = form.getByPlaceholder("Мой проект", { exact: true }), draftName = "Имя не менять";
  const input = form.getByPlaceholder("~/Projects/my-project", { exact: true });
  await name.fill(draftName); await input.fill("~");
  const picker = form.locator(".folder-browser");
  const browse = form.getByRole("button", { name: "Выбрать папку", exact: true });
  const up = picker.getByTitle("На уровень выше", { exact: true });
  const choose = picker.getByRole("button", { name: "Выбрать", exact: true });
  const childButton = picker.getByRole("button", { name: "Папка с пробелами" });
  const pathOnScreen = path => picker.locator(".folder-browser-head").getByText(path, { exact: true }).waitFor();
  const focused = button => button.evaluate(el => el === document.activeElement);
  const focusInPicker = () => picker.evaluate(el => el.contains(document.activeElement));
  const issues = [];

  await browse.press("Enter"); await pathOnScreen(root);
  if (!await focused(browse)) issues.push("The browse button lost focus");
  await childButton.press("Enter"); await pathOnScreen(child);
  if (!await focusInPicker()) issues.push("The opened directory lost focus when the old row disappeared");
  const release = hold();
  try {
    const pending = sentFor(root);
    await up.press("Enter"); await pending;
    assert(await up.isDisabled());
    if (!await focused(up)) issues.push("Up lost focus while waiting");
    await page.keyboard.press("Enter");
  } finally { release(); }
  await pathOnScreen(root);
  assert(await up.isDisabled());
  if (!await focusInPicker()) issues.push("Returning to the root lost focus");
  assert.equal(await input.inputValue(), "~");
  assert.equal(await name.inputValue(), draftName);
  let tabs = 0;
  for (; tabs < 12 && !await focused(choose); tabs++) await page.keyboard.press("Tab");
  if (tabs > 2 || !await focused(choose)) issues.push("Selecting the root needed " + tabs + " Tab presses");
  assert(await focused(choose));
  await page.keyboard.press("Enter");
  assert.equal(await input.inputValue(), root);
  assert.equal(await name.inputValue(), draftName);

  const releaseChild = hold();
  try {
    const pending = sentFor(child);
    await childButton.press("Enter"); await pending;
    await name.evaluate(el => { el.focus(); el.setSelectionRange(3, 3); });
  } finally { releaseChild(); }
  await pathOnScreen(child);
  assert(await focused(name), "The directory response stole focus from the form field");
  assert.equal(await name.evaluate(el => el.selectionStart), 3);
  assert.equal(await input.inputValue(), root);
  await page.keyboard.press("Escape"); await form.waitFor({ state: "detached" });
  assert(await focused(add));
  assert.deepEqual(queries, ["~", child, root, child]);
  assert.deepEqual(profileWrites, []);
  assert.deepEqual(issues, []);
}
