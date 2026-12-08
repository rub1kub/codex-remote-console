import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { paint } from "./test-control-states.mjs";

// Use the real listing and read endpoints; only the project's temporary files change.
export async function testFileNavigation(page, base, dataDir) {
  const projectPath = await mkdtemp(path.join(dataDir, "file-navigation-"));
  const parent = path.join(projectPath, "parent"), oldDir = path.join(parent, "old");
  await mkdir(oldDir, { recursive: true });
  await writeFile(path.join(oldDir, "note.txt"), "Содержимое после переименования");
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Дерево", projectPath } });
  assert(saved.ok());
  const { profile } = await saved.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", () => {});
  await page.goto(base);
  await page.locator(".project-open").waitFor();
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.locator(".command-item").filter({ hasText: "Файлы проекта" }).click();
  const panel = page.getByRole("dialog", { name: "Файлы проекта" });
  const row = name => panel.locator(".file-tree-row").getByText(name, { exact: true });
  await row("parent").click();
  await row("old").waitFor();
  await rename(oldDir, path.join(parent, "renamed"));
  await row("old").click();
  await panel.locator(".folder-error").waitFor();
  assert.equal(await panel.locator(".file-breadcrumbs button").last().innerText(), "parent");
  const response = page.waitForResponse(r => r.url().endsWith("/api/project/tree"));
  await panel.getByRole("button", { name: "Обновить папку" }).click();
  const listing = await response;
  assert.equal(listing.request().postDataJSON().path, "parent", "Refresh targeted the failed child, not the displayed folder");
  assert(listing.ok());
  await row("renamed").click();
  await row("note.txt").click();
  await panel.locator(".file-preview-content").filter({ hasText: "Содержимое после переименования" }).waitFor();
  assert.equal(await panel.locator(".folder-error").count(), 0);
}

export async function testFilePreviewZoom(page, base, dataDir, capture) {
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: 860, height: 620 });
  await page.emulateMedia({ colorScheme: "dark" });
  const projectPath = await mkdtemp(path.join(dataDir, "file-preview-zoom-"));
  const name = "Заметка.txt", firstLine = "Тест окончен";
  const binaryName = "Архив.bin";
  await writeFile(path.join(projectPath, name), [firstLine, "Есть ответ", "Нет ошибок", "Готово"].join("\n"));
  await writeFile(path.join(projectPath, binaryName), Buffer.from([1, 0, 2, 0]));
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Масштаб QA", projectPath } });
  assert.equal(saved.status(), 201);
  const { profile } = await saved.json();
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    theme: "system", autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const sends = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    if (request.type === "sendMessage") sends.push(request);
  }));

  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea"), draft = "Черновик для предпросмотра";
  await editor.fill(draft);
  await editor.press("Home");
  const commands = page.getByRole("button", { name: "Команды", exact: true });
  await commands.click();
  await page.getByRole("dialog", { name: "Команды", exact: true }).getByRole("button", { name: /Файлы проекта/ }).click();
  const dialog = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  const modal = dialog.locator(".file-panel"), tree = dialog.locator(".file-tree-panel"), preview = dialog.locator(".file-preview-panel");
  const isFocused = locator => locator.evaluate(el => el === document.activeElement);
  const copy = preview.getByRole("button", { name: "Скопировать текст файла", exact: true });
  const binaryRow = tree.getByRole("button", { name: binaryName, exact: true });
  const reason = preview.getByText(/^Бинарный файл/);
  const reasonClipping = () => reason.evaluate(el => {
    const clips = [el.closest(".file-preview-panel"), el.closest(".file-panel")].map(clip => {
      const { top, left } = clip.getBoundingClientRect();
      return { top: top + clip.clientTop, bottom: top + clip.clientTop + clip.clientHeight,
        left: left + clip.clientLeft, right: left + clip.clientLeft + clip.clientWidth };
    });
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = [...range.getClientRects()];
    return { full: lines.length, clipped: lines.filter(line => clips.some(clip =>
      line.top < clip.top - 1 || line.bottom > clip.bottom + 1 ||
      line.left < clip.left - 1 || line.right > clip.right + 1)).length };
  });
  await page.setViewportSize({ width: 573, height: 413 }); // 860×620 at 150%.
  await binaryRow.press("Enter");
  await reason.waitFor();
  assert(await copy.isDisabled());
  assert(await isFocused(binaryRow));
  assert.equal(await modal.evaluate(el => el.scrollTop), 0);
  const medium = await reasonClipping();
  assert(medium.full > 0);
  await capture?.(dialog, medium.clipped ? "s231-binary-reason-before" : "s231-binary-reason-150-fixed");
  assert.equal(medium.clipped, 0, `${medium.clipped} of ${medium.full} explanation lines clipped at 150% before scrolling`);

  await page.setViewportSize({ width: 430, height: 310 });
  const copyPath = preview.getByRole("button", { name: "Скопировать относительный путь", exact: true });
  for (let i = 0; i < 5 && !(await isFocused(copyPath)); i++) await page.keyboard.press("Tab");
  assert(await isFocused(copyPath), "Tab must reach the path action with the binary file selected");
  const narrow = await reasonClipping();
  assert(narrow.full > 0);
  assert.equal(narrow.clipped, 0, "The reason and the focused action must be readable together at 200%");
  const reasonId = await reason.getAttribute("id");
  assert(reasonId && (await copy.getAttribute("aria-describedby")) === reasonId);
  await capture?.(dialog, "s231-binary-reason-200-fixed");

  await page.setViewportSize({ width: 860, height: 620 });
  const row = tree.getByRole("button", { name, exact: true });
  await row.press("Enter");
  const content = preview.locator(".file-preview-content").filter({ hasText: firstLine });
  await content.waitFor();
  const attach = preview.getByRole("button", { name: "Вложить", exact: true });
  assert.equal(await reason.count(), 0);
  assert(await copy.isEnabled());
  assert((await preview.boundingBox()).x > (await tree.boundingBox()).x, "Wide layout should keep tree and preview side by side");
  await capture?.(dialog, "s200-01-file-preview-100");

  // Effective CSS viewport of the same Electron window at 200%; don't close the panel.
  await page.setViewportSize({ width: 430, height: 310 });
  assert(await isFocused(row), "Changing viewport must not move focus off the open file");
  await page.keyboard.press("Tab");
  assert(await isFocused(attach), "Tab must reach the first preview action from the tree");
  await page.keyboard.press("Shift+Tab");
  assert(await isFocused(row), "Shift+Tab must return from preview to the open file");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
  assert(await isFocused(copy), "Copy text must also be reachable from the tree");
  await content.scrollIntoViewIfNeeded();

  const reading = await content.evaluate((el, line) => {
    const node = el.firstChild, offset = node.textContent.indexOf(line);
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + line.length);
    const text = range.getBoundingClientRect();
    const clips = [el, el.closest(".file-preview-panel"), el.closest(".file-panel")].map(clip => {
      const left = clip.getBoundingClientRect().left + clip.clientLeft;
      return { left, right: left + clip.clientWidth };
    });
    const left = Math.max(text.left, ...clips.map(clip => clip.left));
    const right = Math.min(text.right, ...clips.map(clip => clip.right));
    return { full: Math.round(text.width), visible: Math.round(Math.max(0, right - left)), overflow: el.scrollWidth - el.clientWidth };
  }, firstLine);
  const controls = await preview.getByRole("button").evaluateAll(buttons => buttons.map(button => {
    const pane = button.closest(".file-preview-panel"), left = pane.getBoundingClientRect().left + pane.clientLeft;
    const bounds = button.getBoundingClientRect();
    return { label: button.textContent, clipped: Math.round(Math.max(0, left - bounds.left, bounds.right - (left + pane.clientWidth))) };
  }));
  const overflow = await modal.evaluate(el => el.scrollWidth - el.clientWidth);
  const treeBounds = await tree.boundingBox(), previewBounds = await preview.boundingBox();
  await capture?.(dialog, reading.visible === reading.full && controls.every(button => button.clipped <= 1)
    ? "s200-03-file-preview-200-fixed" : "s200-02-file-preview-200-before");

  assert(reading.visible >= reading.full - 1 && reading.overflow <= 1,
    `Short line is clipped (${reading.visible} of ${reading.full} CSS px visible); clipped actions: ${JSON.stringify(controls)}`);
  assert.deepEqual(controls.filter(button => button.clipped > 1), [], "Preview actions must not be clipped");
  assert(overflow <= 1, `Dialog overflows horizontally by ${overflow} CSS px`);
  assert(previewBounds.y >= treeBounds.y + treeBounds.height - 1 && Math.abs(previewBounds.x - treeBounds.x) <= 1,
    "Narrow layout should put the preview below the file tree");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await editor.evaluate(el => el.selectionStart), 0);
  assert.deepEqual(sends, []);
}

export async function testFileSearchFocus(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "file-search-focus-"));
  await writeFile(path.join(projectPath, "first-file.txt"), "first-needle\n");
  await writeFile(path.join(projectPath, "next-file.txt"), "next-needle\n");
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Фокус поиска QA", projectPath } });
  assert.equal(saved.status(), 201); const { profile } = await saved.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const sends = [], searches = [];
  page.on("request", r => {
    const url = new URL(r.url()).pathname;
    if (["/api/project/files", "/api/project/search-content"].includes(url)) searches.push(r.postDataJSON().query);
  });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    if (q.type === "sendMessage") sends.push(q);
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea"), draft = "Черновик вне поиска";
  await editor.fill(draft);
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByRole("dialog", { name: "Команды", exact: true }).getByRole("button", { name: /Файлы проекта/ }).click();
  const panel = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  const modes = panel.locator(".file-search-mode");
  const names = panel.getByPlaceholder("Поиск файлов", { exact: true });
  const contents = panel.getByPlaceholder("Поиск по содержимому (как grep)", { exact: true });
  const active = locator => locator.evaluate(el => el === document.activeElement);
  const issues = [];

  await names.fill("first-file"); await names.press("Enter");
  await panel.getByText("first-file.txt", { exact: true }).waitFor();
  await modes.getByRole("button", { name: "Содержимое", exact: true }).press("Enter");
  await contents.fill("first-needle"); await contents.press("Enter");
  await panel.locator(".content-match-row").getByText("first-needle", { exact: true }).waitFor();

  async function clearAndType(field, label, key, query) {
    const clear = panel.getByRole("button", { name: label, exact: true });
    await field.focus(); await page.keyboard.press("Tab");
    assert(await active(clear), "Tab did not reach the clear button");
    await page.keyboard.press(key);
    assert.equal(await field.inputValue(), "");
    if (!await active(field)) issues.push(`${label}: focus on ${await page.evaluate(() => document.activeElement?.tagName)}`);
    await page.keyboard.type(query);
    if (await field.inputValue() !== query) {
      issues.push(`${label}: keystrokes did not reach the search field`);
      await field.fill(query);
    }
    await page.keyboard.press("Enter");
  }

  await clearAndType(contents, "Очистить поиск по содержимому", "Enter", "next-needle");
  await panel.locator(".content-match-row").getByText("next-needle", { exact: true }).waitFor();
  await modes.getByRole("button", { name: "Файлы", exact: true }).press("Enter");
  assert.equal(await names.inputValue(), "first-file");
  await clearAndType(names, "Очистить поиск файлов", "Space", "next-file");
  await panel.getByText("next-file.txt", { exact: true }).waitFor();
  await modes.getByRole("button", { name: "Содержимое", exact: true }).press("Enter");
  assert.equal(await contents.inputValue(), "next-needle");
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sends, []);
  assert.deepEqual(searches, ["first-file", "first-needle", "next-needle", "next-file"]);
  assert.deepEqual(issues, []);
}

export async function testLongFileNames(page, base, dataDir) {
  await page.setViewportSize({ width: 860, height: 620 });
  await page.emulateMedia({ colorScheme: "dark" });
  const projectPath = await mkdtemp(path.join(dataDir, "file-long-names-"));
  const folder = "samples", prefix = "shared-context-".repeat(7);
  const suffixes = ["черновик.txt", "итог.txt"];
  await mkdir(path.join(projectPath, folder));
  for (const [i, suffix] of suffixes.entries()) {
    await writeFile(path.join(projectPath, folder, prefix + suffix), `Preview ${i + 1}`);
  }
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Длинные имена QA", projectPath } });
  assert.equal(saved.status(), 201);
  const { profile } = await saved.json();
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    theme: "system", autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const sends = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    if (request.type === "sendMessage") sends.push(request);
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea"), draft = "Черновик для проверки файлов";
  await editor.fill(draft);
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByRole("dialog", { name: "Команды", exact: true }).getByRole("button", { name: /Файлы проекта/ }).click();
  const panel = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  const names = panel.getByPlaceholder("Поиск файлов", { exact: true });
  const rows = panel.locator(".file-tree-row");
  await rows.filter({ hasText: folder }).click();
  await page.locator(".app-portal.theme-dark .file-panel").waitFor();
  const issues = [];
  const contrast = async (row, state) => {
    const reading = await row.locator(".file-row-start").evaluate(paint);
    if (reading.contrast < 4.5) issues.push(`${state}: file name contrast ${reading.contrast.toFixed(2)}:1`);
  };

  const includedInClip = (row, piece) => row.evaluate((el, piece) => {
    const label = el.querySelector(".file-row-label") ?? el.querySelector("span");
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const offset = node.textContent.indexOf(piece);
      if (offset < 0) continue;
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + piece.length);
      const clip = node.parentElement.closest(".file-row-start, .file-row-end") ?? label;
      const bounds = clip.getBoundingClientRect();
      const rects = [...range.getClientRects()];
      return rects.length > 0 && rects.every(rect => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1)
        ? null
        : `${piece} (${Math.round(range.getBoundingClientRect().width)} px in ${Math.round(bounds.width)} px)`;
    }
    return piece + " not found";
  }, piece);

  for (const mode of ["tree", "search"]) {
    if (mode === "search") {
      await names.fill("shared-context");
      await names.press("Enter");
    }
    const expected = suffixes.map(suffix => (mode === "search" ? folder + "/" : "") + prefix + suffix);
    for (const [i, value] of expected.entries()) {
      const row = panel.getByRole("button", { name: value }).and(rows);
      await row.waitFor();
      await page.mouse.move(1, 1);
      await contrast(row, mode + " dark rest");
      for (const piece of [mode === "search" ? folder + "/" : "shared-", suffixes[i]]) {
        const clipped = await includedInClip(row, piece);
        if (clipped) issues.push(mode + ": clipped " + clipped);
      }
      const beforeHover = (await row.boundingBox()).height;
      await row.hover();
      await contrast(row, mode + " dark hover");
      assert.equal((await row.boundingBox()).height, beforeHover, "Hover changed the row height");
      if (await row.getAttribute("title") !== folder + "/" + prefix + suffixes[i]) issues.push(mode + ": no full relative path on hover");
    }
    const selected = mode === "tree" ? 0 : 1;
    const row = panel.getByRole("button", { name: expected[selected] }).and(rows);
    await page.mouse.move(1, 1);
    await names.focus();
    for (let i = 0; i < 5 && !await row.evaluate(el => el === document.activeElement); i++) {
      await page.keyboard.press("Tab");
    }
    assert(await row.evaluate(el => el.matches(":focus-visible")), mode + ": Tab did not reach the row");
    await contrast(row, mode + " dark focus");
    const wraps = await row.evaluate(el => {
      const label = el.querySelector(".file-row-label") ?? el.querySelector("span");
      const range = document.createRange();
      range.selectNodeContents(label);
      return new Set([...range.getClientRects()].filter(rect => rect.height > 0).map(rect => Math.round(rect.top))).size > 1
        && label.scrollWidth <= label.clientWidth
        && el.closest(".file-tree-list").scrollWidth <= el.closest(".file-tree-list").clientWidth
        && document.documentElement.scrollWidth <= innerWidth;
    });
    if (!wraps || await includedInClip(row, suffixes[selected])) issues.push(mode + ": focus did not reveal the whole name");
    await page.keyboard.press("Enter");
    await panel.locator(".file-preview-content").filter({ hasText: "Preview " + (selected + 1) }).waitFor();
    await names.focus();
    await contrast(row, mode + " dark active");
    if (mode === "search") {
      await page.emulateMedia({ colorScheme: "light" });
      await page.locator(".app-portal.theme-light .file-panel").waitFor();
      await contrast(row, "search light active");
      const other = panel.getByRole("button", { name: expected[0] }).and(rows);
      await contrast(other, "search light rest");
      await other.hover();
      await contrast(other, "search light hover");
    }
  }
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sends, []);
  assert.deepEqual(issues, []);
}
