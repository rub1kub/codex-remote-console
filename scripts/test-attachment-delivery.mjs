import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const { CodexBridge } = createRequire(import.meta.url)("../build/server/codexBridge.js");

async function checkComposerDrop(page, editor, chip, dataDir) {
  const cdp = await page.context().newCDPSession(page);
  const caption = "цитата", final = "LEFT цитата RIGHT";
  const items = [{ mimeType: "text/plain", data: caption }];
  const drop = async (position, files) => {
    for (const type of ["dragEnter", "dragOver", "drop"]) {
      await cdp.send("Input.dispatchDragEvent", { type, ...position, data: { items, files, dragOperationsMask: 1 } });
    }
  };
  try {
    await editor.fill("LEFT  RIGHT");
    const position = await editor.evaluate(input => {
      const box = input.getBoundingClientRect(), style = getComputedStyle(input);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = style.fontSize + " " + style.fontFamily;
      return { x: box.left + input.clientLeft + parseFloat(style.paddingLeft) + ctx.measureText("LEFT ").width,
        y: box.top + input.clientTop + parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2 };
    });
    // CDP drives Chromium's own default insertion, unlike a synthetic DOM drop.
    await drop(position);
    assert.equal(await editor.inputValue(), final, "native text drop must insert once at the drop caret");
    const button = await page.locator(".composer-icon-button").first().boundingBox();
    await drop({ x: button.x + button.width / 2, y: button.y + button.height / 2 });
    assert.equal(await editor.inputValue(), final, "dropping on a control must not edit the draft");
    const file = path.join(dataDir, "drop-note.txt"); await writeFile(file, "Тестовое вложение");
    await drop(position, [file]); await chip("drop-note.txt").waitFor();
    assert.equal(await editor.inputValue(), final, "a file drop must not insert the accompanying text");
    await chip("drop-note.txt").click();
    await editor.fill("");
  } finally { await cdp.detach(); }
}

export async function testAttachmentDelivery(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const profile = { id: "file-qa", name: "Вложения", mode: "local", projectPath: "/fixture/files" };
  const thread = { id: "file-chat", name: "Проверка файлов", preview: "", cwd: profile.projectPath, updatedAt: 1, createdAt: 1, source: "cli", turns: [] };
  const neighbor = { ...thread, id: "neighbor", name: "Соседний чат" };
  const frames = [], bridge = new CodexBridge(profile);
  bridge.rpcStream = { writable: true, destroyed: false, write(line) {
    const rpc = JSON.parse(line);
    if (rpc.method === "turn/start") frames.push(rpc.params.input);
    const result = rpc.method === "thread/resume" ? { thread } : { turn: { id: "turn-" + frames.length } };
    queueMicrotask(() => bridge.handleLine(JSON.stringify({ id: rpc.id, result })));
    return true;
  }, end() {} };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.route("**/api/project/health", r => r.fulfill({ json: { health: {
    cwd: profile.projectPath, isGit: false, dirtyFiles: 0, packageJson: false, packageManager: "npm",
    scripts: [], availableChecks: [], diagnostics: [], sections: [], command: "", exitCode: 0
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(async raw => {
    const q = JSON.parse(raw), emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread, neighbor] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: q.threadId === neighbor.id ? neighbor : thread } });
    if (q.type === "sendMessage") {
      const result = await bridge.sendTurn(q.text, q.threadId, q.input);
      emit({ type: "turn", clientTaskId: q.clientTaskId, result });
      for (const phase of ["started", "completed"]) emit({ type: "notification", message: { method: "turn/" + phase,
        params: { threadId: thread.id, turn: { id: result.turn.id, status: phase === "started" ? "inProgress" : "completed" } } } });
    }
  }));
  const editor = page.locator(".composer textarea"), send = page.locator(".composer .send-button");
  const picker = page.locator('.composer input[type="file"]');
  const chip = name => page.getByRole("button", { name: "Убрать вложение: " + name, exact: true });
  const attachmentText = (name, value) => ({ type: "text", text: `<attachment name="${name}">\n${value}\n</attachment>`, text_elements: [] });
  async function submit() {
    const count = frames.length;
    await send.click();
    await page.getByText("Codex закончил", { exact: true }).first().waitFor();
    assert.equal(frames.length, count + 1);
    return frames[count];
  }
  const select = chat => page.locator(".thread-main").getByText(chat.name, { exact: true }).click();
  await page.goto(base); await page.locator(".project-open").click(); await select(thread);
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  await checkComposerDrop(page, editor, chip, dataDir);
  assert.equal(frames.length, 0, "dropping text or files must never send a turn");
  const same = "отчёт.txt", left = "Общий заголовок\nверсия A\n", right = "Общий заголовок\nверсия B\n";
  await picker.setInputFiles([right, left].map(text => ({ name: same, mimeType: "text/plain", buffer: Buffer.from(text) })));
  const previewButtons = page.getByRole("button", { name: /^Просмотреть вложение: отчёт\.txt/ });
  const modal = page.getByRole("dialog", { name: "Предпросмотр вложения" });
  await previewButtons.nth(1).waitFor();
  assert.notEqual(await previewButtons.nth(0).getAttribute("aria-label"), await previewButtons.nth(1).getAttribute("aria-label"));
  for (const [i, text] of [right, left].entries()) {
    assert((await previewButtons.nth(i).innerText()).includes(`№${i + 1} · ${Buffer.byteLength(text)} Б`));
    await previewButtons.nth(i).press("Enter");
    await modal.waitFor(); assert.equal(await modal.locator("pre").textContent(), text);
    await modal.press("Escape"); await modal.waitFor({ state: "detached" });
    assert(await previewButtons.nth(i).evaluate(el => el === document.activeElement));
  }
  const removeCopy = page.getByRole("button", { name: /^Убрать вложение: отчёт\.txt.*№2/ });
  await removeCopy.press("Space");
  assert(await chip(same).evaluate(el => el === document.activeElement));
  assert.equal(frames.length, 0, "inspection and removal must not submit the draft");
  assert.deepEqual(await submit(), [attachmentText(same, right)]);
  const empty = { name: "пустой.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) };
  await picker.setInputFiles(empty); await chip(empty.name).waitFor();
  await page.getByRole("button", { name: "Просмотреть вложение: " + empty.name, exact: true }).click();
  await modal.getByText("Файл пустой.").waitFor(); await modal.getByText("0 Б", { exact: true }).waitFor();
  await modal.getByRole("button", { name: "Закрыть" }).click();
  await editor.fill("Описание");
  assert.deepEqual(await submit(), [{ type: "text", text: "Описание", text_elements: [] }, attachmentText(empty.name, "")]);
  await picker.setInputFiles(empty); await chip(empty.name).waitFor();
  assert.deepEqual(await submit(), [attachmentText(empty.name, "")]);
  // The byte ceiling includes the whole file. At the old UTF-16 cutoff the
  // next code point is a surrogate pair; the final marker must arrive intact.
  const start = "A".repeat(119_999) + "🙂", end = "\nПоследняя строка\n";
  const original = start + "b".repeat(220_000 - Buffer.byteLength(start + end)) + end;
  const name = "граница.txt", expected = attachmentText(name, original).text;
  await picker.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(original) });
  await chip(name).waitFor();
  const received = await submit();
  assert.equal(received.length, 1); assert.equal(received[0].type, "text");
  assert.equal(received[0].text.length, expected.length, "accepted attachment was truncated before turn/start");
  assert(received[0].text === expected, "text changed between selection and turn/start");
  await picker.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(original + "!") });
  await page.locator(".attachment-notice").filter({ hasText: "220 000 байт" }).waitFor();
  assert.equal(await chip(name).count(), 0); assert(await send.isDisabled());
  // A native chooser may infer the MIME from the extension. Exercise an actual
  // File with an empty type through the same file-input change event.
  await picker.evaluate(el => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["первая\nвторая"], "notes.TXT"));
    transfer.items.add(new File([new Uint8Array([0, 1])], "example.bin", { type: "application/octet-stream" }));
    el.files = transfer.files; el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await chip("notes.TXT").waitFor();
  const notice = page.locator(".attachment-notice").filter({ hasText: "example.bin" });
  await notice.waitFor(); assert.equal(await chip("example.bin").count(), 0);
  assert.deepEqual(await submit(), [attachmentText("notes.TXT", "первая\nвторая")]);
  await picker.setInputFiles({ name: "example.bin", mimeType: "application/octet-stream", buffer: Buffer.from([0, 1]) });
  await notice.waitFor(); assert(await send.isDisabled());
  await editor.fill("Только текст"); assert.deepEqual(await submit(), [{ type: "text", text: "Только текст", text_elements: [] }]);
  assert.equal(await page.getByText(/Вложения:.*example\.bin/).count(), 0);

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1kAAAAASUVORK5CYII=", "base64");
  await picker.setInputFiles([{ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("draft") },
    { name: "pixel.png", mimeType: "image/png", buffer: png }]);
  await chip("pixel.png").waitFor();
  const before = frames.length;
  for (const via of ["enter", "suggestion"]) {
    await editor.fill("/status");
    if (via === "enter") await editor.press("Enter");
    else await page.locator(".slash-suggest button").filter({ hasText: "/status" }).click();
    const panel = page.getByRole("dialog", { name: "Проверка проекта" });
    await panel.waitFor(); await panel.press("Escape");
    assert.equal(await editor.inputValue(), "");
    assert(await chip("note.txt").isVisible() && await chip("pixel.png").isVisible());
    assert.equal(frames.length, before, "opening a panel must not send anything to the agent");
  }
  const question = "/settings\nЧто означает этот пункт меню?\n";
  await editor.fill(question);
  assert.deepEqual(await submit(), [{ type: "text", text: question, text_elements: [] },
    attachmentText("note.txt", "draft"), { type: "image", url: "data:image/png;base64," + png.toString("base64"), detail: "auto" }]);
  const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
  assert.equal(await settings.count(), 0, "a question opened settings");
  const sent = frames.length;
  await editor.fill("/settings  "); await editor.press("Enter");
  await settings.waitFor(); await settings.press("Escape");
  assert.equal(frames.length, sent, "a bare shortcut sent a turn");
  const sameLine = "/archive зачем нужна эта команда?";
  await editor.fill(sameLine);
  assert.deepEqual(await submit(), [{ type: "text", text: sameLine, text_elements: [] }]);

  const pixels = (await page.evaluate(() => ["#bd2b34", "#27499e"].map(color => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d"); context.fillStyle = color; context.fillRect(0, 0, 32, 32);
    return canvas.toDataURL("image/png").split(",")[1];
  }))).map(value => Buffer.from(value, "base64"));
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  const imageDigest = url => digest(Buffer.from(url.split(",")[1], "base64"));
  assert.notEqual(digest(pixels[0]), digest(pixels[1]));
  const imageName = "рисунок.png", draft = "Черновик с картинкой";
  await picker.setInputFiles(pixels.map(buffer => ({ name: imageName, mimeType: "image/png", buffer })));
  await page.locator(".attachment-chip.image").nth(1).waitFor();
  const openImage = number => page.getByRole("button", { name: new RegExp("^Просмотреть вложение: рисунок\\.png.*№" + number) });
  assert.equal(await openImage(1).count(), 1, "an image chip only offered removal, not preview");
  const beforePreview = frames.length;
  await editor.fill(draft);
  for (const [i, expected] of pixels.entries()) {
    const open = openImage(i + 1);
    await open.press("Enter");
    const image = modal.getByRole("img", { name: new RegExp("рисунок\\.png.*№" + (i + 1)) });
    await image.waitFor();
    assert.equal(imageDigest(await image.getAttribute("src")), digest(expected));
    await page.keyboard.press("Escape"); await modal.waitFor({ state: "detached" });
    assert(await open.evaluate(el => el === document.activeElement));
  }
  await page.getByRole("button", { name: /^Убрать вложение: рисунок\.png.*№1/ }).press("Space");
  assert(await chip(imageName).evaluate(el => el === document.activeElement));
  await select(neighbor); assert.equal(await chip(imageName).count(), 0);
  await select(thread); await chip(imageName).waitFor();
  assert.equal(await editor.inputValue(), draft);
  assert.equal(frames.length, beforePreview, "opening or removing an image sent the draft");
  const [text, image, ...extra] = await submit();
  assert.deepEqual(text, { type: "text", text: draft, text_elements: [] });
  assert.equal(image.type, "image"); assert.equal(image.detail, "auto");
  assert.equal(imageDigest(image.url), digest(pixels[1])); assert.deepEqual(extra, []);
}
