import assert from "node:assert/strict";

export async function testSlashSuggestions(page, base) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 574, height: 414 }); // 860×620 at 150%.
  const profile = { id: "slash-qa", mode: "local", name: "Команды в черновике", projectPath: "/fixture/slash" };
  const requests = [], sends = [];
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, enterToSend: true, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.route("**/api/project/tree", route => {
    requests.push(route.request().postDataJSON().path ?? "");
    return route.fulfill({ json: { listing: { currentPath: ".", entries: [{ path: "test.txt", name: "test.txt", kind: "file" }] } } });
  });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    if (["sendMessage", "reviewStart", "deleteThread", "archiveThread"].includes(request.type)) sends.push(request.type);
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea"), menu = page.locator(".slash-suggest");
  const files = menu.getByRole("button", { name: /\/files Файлы проекта/ });
  const panel = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const issues = [];
  const open = async () => {
    await editor.fill("");
    await editor.press("/");
    await files.waitFor();
  };
  const escaped = async () => {
    await page.keyboard.press("Escape");
    if (await menu.count() || !await focused(editor)) issues.push("Escape must dismiss suggestions and leave focus in the editor");
    assert.equal(await editor.inputValue(), "/");
  };

  await open();
  await page.keyboard.press("Tab");
  if (!await focused(menu.getByRole("button").first())) issues.push("Tab from the editor must reach the first suggestion");
  await files.focus(); // On the old build, the same control was reached with seven Shift+Tab presses.
  await escaped();

  await page.keyboard.press("f");
  if (await editor.inputValue() !== "/f") issues.push("The next character did not reach the draft after Escape");
  await page.locator('.composer input[type="file"]').setInputFiles({
    name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic draft attachment"),
  });
  const attachment = page.locator(".attachment-chip").filter({ hasText: "draft.txt" });
  await attachment.waitFor();
  await open();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  if (!await focused(files) || !await files.evaluate(el => el.matches(":focus-visible"))) {
    issues.push("Two Down presses must reach a visible Files button");
    await files.focus();
  }
  await page.keyboard.press("Enter");
  await panel.getByText("test.txt", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  if (!await focused(editor)) issues.push("Escape from the Files panel did not restore the editor");
  assert.equal(await editor.inputValue(), "");
  assert.equal(await attachment.count(), 1);

  await open();
  const bounds = await menu.evaluate(el => {
    const box = el.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, height: innerHeight };
  });
  if (bounds.top < 0 || bounds.bottom > bounds.height) issues.push("Suggestions extend outside the viewport: " + JSON.stringify(bounds));
  await page.locator("#project-sidebar").getByText("Проекты", { exact: true }).click();
  if (await menu.count()) issues.push("Clicking outside must dismiss suggestions");
  assert.equal(await editor.inputValue(), "/");
  assert.equal(await attachment.count(), 1);

  await editor.fill("/\n");
  await page.keyboard.press("ArrowUp");
  assert(await focused(editor), "Editing a multiline draft must not move focus into slash suggestions");
  assert.equal(requests.length, 1);
  assert.deepEqual(sends, []);
  assert.deepEqual(issues, []);
}
