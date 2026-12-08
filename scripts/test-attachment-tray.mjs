import assert from "node:assert/strict";

export async function testAttachmentTray(page, base, capture) {
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const profile = { id: "tray-qa", name: "Лимит вложений", mode: "local", projectPath: "/fixture/tray" };
  const thread = { id: "tray-qa-chat", name: "Черновик QA", preview: "", cwd: profile.projectPath, turns: [],
    status: "idle", source: "cli", createdAt: 1, updatedAt: 1 };
  const sends = [];
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    theme: "system", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
    if (request.type === "sendMessage") sends.push(request);
  }));

  const composer = page.locator(".composer"), editor = composer.locator("textarea");
  const attach = composer.getByTitle("Прикрепить файл или изображение", { exact: true });
  const remove = name => composer.getByRole("button", { name: `Убрать вложение: ${name}`, exact: true });
  const accepted = () => composer.locator(".attachment-remove").evaluateAll(buttons =>
    buttons.map(button => button.getAttribute("title").replace("Убрать вложение: ", "")));
  const focusVisible = locator => locator.evaluate(el => el === document.activeElement && el.matches(":focus-visible"));
  const draft = "Текст черновика S226";
  const files = Array.from({ length: 11 }, (_, i) => ({
    name: `QA-${String(i + 1).padStart(2, "0")}.txt`, mimeType: "text/plain", buffer: Buffer.from(`fixture ${i + 1}\n`),
  }));
  const [first, ninth, tenth, eleventh] = [files[0].name, files[8].name, files[9].name, files[10].name];
  async function pick(selection) {
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await chooser).setFiles(selection);
  }
  const visibleInChat = locator => locator.evaluate(el => {
    const boxes = [el.closest(".chat"), el.closest(".attachment-strip")].filter(Boolean).map(container => {
      const rect = container.getBoundingClientRect();
      return { top: rect.top + container.clientTop, bottom: rect.top + container.clientTop + container.clientHeight };
    });
    const rect = el.getBoundingClientRect();
    return { top: Math.round(rect.top), bottom: Math.round(rect.bottom),
      fits: rect.height > 0 && rect.top >= Math.max(0, ...boxes.map(box => box.top)) - 1
        && rect.bottom <= Math.min(innerHeight, ...boxes.map(box => box.bottom)) + 1 };
  });

  await page.goto(base);
  await page.locator(".project-open").click();
  await page.locator(".thread-main").getByText(thread.name, { exact: true }).click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  // Effective CSS viewport of an 860×620 Electron window at 200%.
  await page.setViewportSize({ width: 430, height: 310 });
  await editor.fill(draft); await editor.press("Home");
  const caret = await editor.evaluate(el => el.selectionStart);
  await page.keyboard.press("Tab");
  assert(await focusVisible(attach));
  await pick(files);
  const notice = composer.getByRole("status").filter({ hasText: /Лимит: 10 вложений.*QA-11\.txt/ });
  await notice.waitFor();
  assert.deepEqual(await accepted(), files.slice(0, 10).map(file => file.name));
  const layout = { notice: await visibleInChat(notice), editor: await visibleInChat(editor),
    attach: await visibleInChat(attach), send: await visibleInChat(composer.locator(".send-button")) };
  const fits = Object.values(layout).every(rect => rect.fits);
  await capture?.(page.locator(".app-shell"), `s226-attachment-tray-${fits ? "fixed" : "before"}`);
  assert(fits, `Attachment limit pushes the composer out of the viewport: ${JSON.stringify(layout)}`);
  assert(await notice.evaluate(el => el.scrollHeight <= el.clientHeight + 1), "The name of the skipped file must be visible");
  assert(await focusVisible(attach));

  await page.keyboard.press("Shift+Tab"); assert(await focusVisible(editor));
  await page.keyboard.press("Shift+Tab");
  assert(await focusVisible(remove(tenth)) && (await visibleInChat(remove(tenth))).fits);
  for (let i = 0; i < 18; i++) await page.keyboard.press("Shift+Tab");
  assert(await focusVisible(remove(first)) && (await visibleInChat(remove(first))).fits);
  for (let i = 0; i < 18; i++) await page.keyboard.press("Tab");
  assert(await focusVisible(remove(tenth)) && (await visibleInChat(remove(tenth))).fits);
  await page.keyboard.press("Space");
  assert(await focusVisible(remove(ninth)) && (await visibleInChat(remove(ninth))).fits);
  await page.keyboard.press("Tab"); assert(await focusVisible(editor));
  await page.keyboard.press("Tab"); assert(await focusVisible(attach));
  await pick([files[10]]);
  await remove(eleventh).waitFor(); assert.equal(await notice.count(), 0);
  assert.deepEqual(await accepted(), [...files.slice(0, 9), files[10]].map(file => file.name));
  await page.keyboard.press("Shift+Tab"); assert(await focusVisible(editor));
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await editor.evaluate(el => el.selectionStart), caret);
  assert.deepEqual(sends, []);
}
