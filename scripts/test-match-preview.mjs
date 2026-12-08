import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

// Real local search + bounded local read in a disposable profile. No CLI or SSH.
export async function testMatchPreview(page, base, dataDir, capture) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "match-preview-"));
  const target = path.join(projectPath, "example.txt");
  const lines = Array.from({ length: 900 }, (_, i) => i + ":" + "x".repeat(172));
  lines[0] = ""; lines[1] = ""; lines[3] = "__CODEX_REMOTE_SECTION__ content";
  for (const n of [9, 220, 900]) lines[n - 1] = "  MATCH #" + n;
  const term = "Price.total(v2)";
  for (const [n, prefix] of [[10, 394], [11, 1100], [12, 12]]) {
    lines[n - 1] = "я".repeat(prefix) + term + "🙂".repeat(220) + term;
  }
  await writeFile(target, lines.join("\r\n") + "\r\n");
  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Совпадения QA", projectPath } });
  assert(res.ok()); const { profile } = await res.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw);
    if (q.type === "connect") socket.send(JSON.stringify({ type: "connection", status: "connected", profile }));
    if (q.type === "listThreads") socket.send(JSON.stringify({ type: "threads", viewId: q.viewId, result: { data: [] } }));
  }));
  let reads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/project/file") reads++; });
  await page.goto(base); await page.locator(".project-open").click();
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.locator(".command-item").filter({ has: page.getByText("Файлы проекта", { exact: true }) }).click();
  await page.getByRole("button", { name: "Содержимое", exact: true }).click();
  const search = page.getByPlaceholder("Поиск по содержимому (как grep)");
  await search.fill("MATCH #"); await search.press("Enter");
  const row = n => page.locator(".content-match-row").filter({ has: page.locator("small", { hasText: new RegExp("^" + n + "$") }) });
  const active = page.locator(".preview-line.active");
  for (const n of [9, 220]) {
    await row(n).click(); await page.locator(`.preview-line.active[data-line="${n}"]`).waitFor();
    assert.equal(await active.locator(".preview-line-text").textContent(), lines[n - 1]);
    assert.equal(await row(n).getAttribute("aria-current"), "location");
  }
  await row(900).click();
  const fallback = page.locator(".file-match-fallback");
  await fallback.getByText("Строка 900 за пределами предпросмотра.").waitFor();
  assert.equal(await fallback.locator("code").textContent(), lines[899]);
  assert.equal(await page.locator(".content-match-row.active, .preview-line.active").count(), 0);
  await fallback.getByText("Показать начало файла").click();
  assert((await fallback.locator("pre").textContent()).includes("__CODEX_REMOTE_SECTION__ content"));
  assert.equal(reads, 3);
  // A file can shrink between search and click. Do not select an unrelated
  // line just because the old line number is still in range.
  await writeFile(target, lines.slice(0, 8).join("\n") + "\nдругой текст\n");
  await row(9).click(); await fallback.getByText("Строка 9 изменилась после поиска.").waitFor();
  await row(220).click(); await fallback.getByText("Строки 220 больше нет в файле.").waitFor();
  await search.fill(""); assert.equal(await fallback.locator("code").textContent(), lines[219]);
  assert.equal(reads, 5);
  await writeFile(target, lines.join("\n") + "\n");
  await search.fill(term.toLowerCase()); await search.press("Enter");
  for (const n of [10, 11, 12]) {
    await row(n).locator("mark").first().waitFor();
    assert.equal(await row(n).count(), 1);
    assert.equal(await row(n).locator("mark").first().textContent(), term);
    const withinRow = await row(n).evaluate(el => {
      const box = el.querySelector("span").getBoundingClientRect();
      const hit = el.querySelector("mark").getBoundingClientRect();
      return hit.left >= box.left && hit.right <= box.right;
    });
    assert(withinRow, "Matched word is clipped in the results list");
    await row(n).click(); await page.locator(`.preview-line.active[data-line="${n}"]`).waitFor();
    assert.equal(await active.locator(".preview-line-text").textContent(), lines[n - 1]);
  }
  lines[9] = "другая строка";
  await writeFile(target, lines.join("\n") + "\n");
  await row(10).click(); await fallback.getByText("Строка 10 изменилась после поиска.").waitFor();

  if (process.platform !== "win32") {
    const file = "Смена:12:план.txt", content = "[qa] совпадение в другом файле";
    await writeFile(path.join(projectPath, file), `Вступление\n\nТекст\n${content}\n`);
    await page.setViewportSize({ width: 574, height: 480 });
    await search.fill("[QA]"); await search.press("Enter");
    const result = page.locator(".content-match-row").filter({ hasText: content });
    await result.waitFor();
    assert.equal(await page.locator(".content-match-file").getAttribute("title"), file);
    assert.equal(await result.locator("small").textContent(), "4");
    await result.press("Enter");
    await page.locator('.preview-line.active[data-line="4"]').waitFor();
    assert.equal(await active.locator(".preview-line-text").textContent(), content);
    assert.equal(await result.getAttribute("aria-current"), "location");
    await capture?.(page.getByRole("dialog", { name: "Файлы проекта", exact: true }), "s239-content-path-fixed");
  }
}

export async function testMatchForcedColors(page, base, dataDir, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 574, height: 414 }); // 860×620 at 150%.
  await page.emulateMedia({ forcedColors: "none" });
  const projectPath = await mkdtemp(path.join(dataDir, "match-contrast-"));
  await writeFile(path.join(projectPath, "Тест.txt"), "Вводная строка\nА: delta начало\nПромежуток\nБ: delta итог\n");
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Контраст QA", projectPath } });
  assert(saved.ok());
  const { profile } = await saved.json();
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  const sends = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    if (request.type === "sendMessage") sends.push(request.type);
  }));
  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea"), draft = "Черновик вне поиска по файлам";
  await editor.fill(draft);
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.locator(".command-item").filter({ hasText: "Файлы проекта" }).press("Enter");
  const panel = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  await panel.getByRole("button", { name: "Содержимое", exact: true }).click();
  const search = panel.getByPlaceholder("Поиск по содержимому (как grep)");
  await search.fill("delta"); await search.press("Enter");
  const first = panel.getByRole("button", { name: /delta начало/ }), second = panel.getByRole("button", { name: /delta итог/ });
  await first.press("Enter");
  const active = panel.locator(".preview-line.active");
  await active.waitFor();
  assert.equal(await active.getAttribute("data-line"), "2");
  assert.equal(await first.getAttribute("aria-current"), "location");
  assert.equal(await first.locator("mark").textContent(), "delta");
  await page.keyboard.press("Tab");
  const focused = locator => locator.evaluate(el => el === document.activeElement && el.matches(":focus-visible"));
  assert(await focused(second), "Tab did not reach the other result");
  const rowMarker = locator => locator.evaluate(el => getComputedStyle(el, "::after").borderTopStyle);
  const lineMarker = locator => locator.evaluate(el => getComputedStyle(el).outlineStyle);
  assert.equal(await rowMarker(first), "none", "The high-contrast marker should not affect the normal palette");
  assert.equal(await lineMarker(active), "none");
  await capture?.(page.locator("body"), "s197-01-match-normal");

  await page.emulateMedia({ forcedColors: "active" });
  assert(await page.evaluate(() => matchMedia("(forced-colors: active)").matches));
  assert(await focused(second), "Changing the palette moved keyboard focus");
  const selectionStyle = await rowMarker(first);
  const previewStyle = await lineMarker(active);
  await capture?.(page.locator("body"), selectionStyle === "dashed" ? "s197-03-match-forced-fixed" : "s197-02-match-forced-before");
  assert.deepEqual([selectionStyle, previewStyle], ["dashed", "dashed"], "Forced colors hid the opened result or its preview line");
  const modes = panel.locator(".file-search-mode");
  const mode = modes.getByRole("button", { name: "Содержимое", exact: true });
  const otherMode = modes.getByRole("button", { name: "Файлы", exact: true });
  assert.equal(await mode.getAttribute("aria-pressed"), "true");
  assert.equal(await otherMode.getAttribute("aria-pressed"), "false");
  assert.deepEqual([await rowMarker(mode), await rowMarker(otherMode)], ["dashed", "none"], "Forced colors hid the current search mode");
  assert.equal(await second.evaluate(el => getComputedStyle(el).outlineStyle), "solid", "Keyboard focus looks like selection");
  assert.equal(await first.locator("mark").textContent(), "delta");
  await page.keyboard.press("Enter");
  await panel.locator('.preview-line.active[data-line="4"]').waitFor();
  assert.equal(await second.getAttribute("aria-current"), "location");
  assert.equal(await rowMarker(first), "none");
  assert.equal(await rowMarker(second), "dashed");
  assert(await focused(second) && await second.evaluate(el => getComputedStyle(el).outlineStyle === "solid"),
    "A focused result should display both its keyboard focus and the selected state");
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sends, []);
}

export async function testMatchQueryOwnership(page, base, dataDir, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 574, height: 414 }); // 860×620 at 150%.
  const projectPath = await mkdtemp(path.join(dataDir, "match-query-"));
  const filename = "qa-search.txt";
  const firstTerm = "QA_FIRST", nextTerm = "QA_SECOND";
  const lines = Array.from({ length: 170 }, (_, i) => `Строка ${i + 1}`);
  for (const n of [17, 90]) lines[n - 1] += ` ${firstTerm}`;
  lines[145] += ` ${nextTerm}`;
  await writeFile(path.join(projectPath, filename), lines.join("\n") + "\n");
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Запросы QA", projectPath } });
  assert(saved.ok());
  const { profile } = await saved.json();
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, theme: "dark", autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  const sends = [], reads = [];
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/project/file") reads.push(req.postDataJSON().path); });
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    if (request.type === "sendMessage") sends.push(request.type);
  }));
  await page.goto(base);
  await page.locator(".project-open").press("Enter");
  const editor = page.locator(".composer textarea"), draft = "Черновик вне поиска по файлам";
  await editor.fill(draft);
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.locator(".command-item").filter({ hasText: "Файлы проекта" }).press("Enter");
  const panel = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  await panel.getByRole("button", { name: "Содержимое", exact: true }).click();
  const search = panel.getByPlaceholder("Поиск по содержимому (как grep)");
  const row = n => panel.locator(".content-match-row").filter({ has: page.locator("small", { hasText: new RegExp(`^${n}$`) }) });
  const active = panel.locator(".preview-line.active"), body = panel.locator(".file-preview-content.lined");
  const stale = panel.getByText("Открыт из предыдущего поиска.", { exact: true });
  const open = n => row(n).press("Enter");
  const query = async term => { await search.fill(term); await search.press("Enter"); };

  await query(firstTerm);
  await open(17); await panel.locator('.preview-line.active[data-line="17"]').waitFor();
  assert.equal(await row(17).getAttribute("aria-current"), "location");
  const previousScroll = await body.evaluate(el => el.scrollTop);
  await query(nextTerm); await row(146).waitFor();
  const staleHighlight = await active.count();
  await capture?.(panel, staleHighlight ? "s254-previous-search-before" : "s254-previous-search-fixed");
  assert.equal(staleHighlight, 0, "The new results coexist with a highlighted line from the previous search");
  assert.equal(await row(146).getAttribute("aria-current"), null);
  await stale.waitFor();
  assert(await stale.evaluate(el => {
    const note = el.getBoundingClientRect();
    const clip = el.closest(".file-panel").getBoundingClientRect();
    return note.top >= Math.max(0, clip.top) && note.bottom <= Math.min(innerHeight, clip.bottom);
  }), "The previous-search note is outside the visible panel");
  assert(await body.isVisible());
  assert.equal(await body.evaluate(el => el.scrollTop), previousScroll, "Changing the search moved the open file");
  assert.deepEqual(reads, [filename]);

  await search.focus();
  for (let i = 0; i < 5 && !await row(146).evaluate(el => el === document.activeElement); i++) await page.keyboard.press("Tab");
  assert(await row(146).evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
  await page.keyboard.press("Enter"); await panel.locator('.preview-line.active[data-line="146"]').waitFor();
  assert.equal(await row(146).getAttribute("aria-current"), "location");
  assert(await row(146).evaluate(el => el === document.activeElement));
  assert.equal(await stale.count(), 0);
  await capture?.(panel, "s254-current-search-fixed");
  // Even the same text opens a fresh result set. Do not select it by coincidence.
  const searchReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/project/search-content");
  await search.press("Enter"); await (await searchReply).finished(); await row(146).waitFor();
  assert.equal(await row(146).getAttribute("aria-current"), null);
  assert.equal(await active.count(), 0);
  assert.deepEqual(reads, [filename, filename]);

  let release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const held = new Promise(resolve => { started = resolve; });
  await page.route("**/api/project/file", async route => {
    started(); await pending; await route.continue();
  }, { times: 1 });
  await query(firstTerm);
  const readReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/project/file");
  await open(90); await held;
  try { await query(nextTerm); await row(146).waitFor(); }
  finally { release(); }
  const completed = await readReply;
  assert(completed.ok()); await completed.finished();
  // Let the completed fetch reach React before checking for an obsolete preview.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await panel.locator(".file-preview-content").count(), 0, "A late read from the previous query reopened its preview");
  assert.equal(await row(146).getAttribute("aria-current"), null);
  await open(146); await panel.locator('.preview-line.active[data-line="146"]').waitFor();
  assert.deepEqual(reads, [filename, filename, filename, filename]);
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert(await editor.evaluate(el => el === document.activeElement));
  assert.deepEqual(sends, []);
}
