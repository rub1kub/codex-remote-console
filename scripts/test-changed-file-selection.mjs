import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testChangedFileSelection(page, base, dataDir, capture) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "changed-files-"));
  const git = (...args) => execFileSync("git", args, { cwd: projectPath, encoding: "utf8" });
  const files = ["Первый вариант", "Второй [пример]"].map(dir => dir + "/сводки/Отчёт  проекта.md");
  const oldLine = String.raw`-- "\320\237"`;
  const bodyLine = "x".repeat(170);
  git("init", "--quiet");
  git("config", "--local", "core.quotePath", "true");
  for (const file of files) {
    await mkdir(path.join(projectPath, path.dirname(file)), { recursive: true });
    await writeFile(path.join(projectPath, file), oldLine + "\n");
  }
  git("add", ".");
  git("-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  for (const [i, file] of files.entries()) await writeFile(path.join(projectPath, file), `after-${i}\n${bodyLine}\n`);
  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Изменения задачи", projectPath } });
  assert(res.ok()); const { profile } = await res.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  const thread = { id: "A", name: "QA", cwd: projectPath, source: "cli", updatedAt: 1, createdAt: 1, turns: [] };
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    const event = (method, extra) => emit({ type: "notification", message: { method, params: { threadId: thread.id, turnId: "turn", ...extra } } });
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread } });
    if (q.type === "sendMessage") {
      const turn = { id: "turn" };
      emit({ type: "turn", clientTaskId: q.clientTaskId, result: { turn } });
      event("turn/started", { turn });
      event("item/completed", { item: { id: "files", type: "fileChange", changes: files.map((path, i) => i ? { path } : { path, operation: "update" }) } });
      event("item/completed", { item: { id: "answer", type: "agentMessage", text: "Готово." } });
      event("turn/completed", { turn: { ...turn, status: "completed" } });
    }
  }));
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    writeText: async text => { window.copiedPatch = text; }
  } }));
  const requests = [];
  page.on("request", r => { if (new URL(r.url()).pathname === "/api/project/diff") requests.push(r.postDataJSON().files); });
  await page.goto(base); await page.locator(".project-open").click(); await page.locator(".thread-main").click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  const editor = page.locator(".composer textarea");
  await editor.fill("Проверить файлы"); await page.locator(".composer .send-button").click();
  const summary = page.locator(".file-summary-list"), dialog = page.getByRole("dialog", { name: "Изменения" });
  await summary.waitFor(); await editor.fill("Мой черновик");
  async function check(button, file, narrow = false) {
    await button.press("Enter");
    const copy = dialog.getByRole("button", { name: "Копировать patch" }); await copy.waitFor();
    assert.deepEqual(requests.at(-1), [file], "a file button requested changes for other files");
    assert.equal(await dialog.locator(".modal-head p").textContent(), file);
    const rawStatus = git("--literal-pathspecs", "status", "--short", "--", file);
    assert.match(rawStatus, /\\[23][0-7]{2}/, "The fixture did not produce octal-quoted paths");
    assert.equal(await dialog.locator("pre").textContent(), ` M "${file}"\n`, "The displayed status hides the file name behind Git escapes");
    const header = dialog.locator(".diff-lines code.file");
    assert.equal(await header.textContent(), `diff --git "a/${file}" "b/${file}"`);
    await dialog.getByText(`--- "a/${file}"`, { exact: true }).waitFor();
    await dialog.getByText(`+++ "b/${file}"`, { exact: true }).waitFor();
    await dialog.getByText("-" + oldLine, { exact: true }).waitFor();
    if (narrow) {
      const viewport = page.viewportSize();
      await page.setViewportSize({ width: 540, height: 620 });
      const geometry = await header.evaluate(el => {
        const row = el.getBoundingClientRect(), container = el.parentElement;
        const text = document.createRange(); text.selectNodeContents(el);
        return { wraps: row.height > 1.5 * Number.parseFloat(getComputedStyle(el).lineHeight),
          fits: [...text.getClientRects()].every(r => r.right <= container.getBoundingClientRect().right + 1),
          horizontalScrollForBody: container.scrollWidth > container.clientWidth };
      });
      assert.deepEqual(geometry, { wraps: true, fits: true, horizontalScrollForBody: true },
        "Long file headers must wrap without changing how the diff body scrolls");
      await capture?.(dialog.locator(".diff-viewer"), "s150-readable-git-paths");
      await page.setViewportSize(viewport);
    }
    await copy.click(); await dialog.getByText("Скопировано").waitFor();
    assert.equal(await page.evaluate(() => window.copiedPatch), git("--literal-pathspecs", "diff", "--no-ext-diff", "--minimal", "--", file));
    assert.equal(await readFile(path.join(projectPath, file), "utf8"), `after-${files.indexOf(file)}\n${bodyLine}\n`);
    assert.equal(git("status", "--short", "--", file), rawStatus);
    await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
    assert(await button.evaluate(el => el === document.activeElement)); assert.equal(await editor.inputValue(), "Мой черновик");
  }
  await check(summary.getByTitle(files[1], { exact: true }), files[1], true);
  await page.getByRole("button", { name: "Открыть детали задачи" }).click();
  const inspector = page.locator(".inspector-files");
  for (const surface of [summary, inspector]) for (const file of files) {
    const button = surface.getByRole("button", { name: "Открыть изменения: " + file, exact: true });
    assert.equal(await button.getAttribute("title"), file);
    assert((await button.innerText()).includes(file.split("/")[0]), "both controls look like the same file");
  }
  await check(inspector.getByRole("button", { name: "Открыть изменения: " + files[0], exact: true }), files[0]);

  const file = files[1];
  git("rm", "--cached", "--", file);
  git("-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "untrack fixture");
  await writeFile(path.join(projectPath, file), "добавлено  \nбез переноса");
  const expected = spawnSync("git", ["diff", "--no-index", "--no-ext-diff", "--minimal", "--", "/dev/null", file],
    { cwd: projectPath, encoding: "utf8" });
  assert.equal(expected.status, 1);
  const statusBefore = git("status", "--short", "--", file);
  const button = inspector.getByRole("button", { name: "Открыть изменения: " + file, exact: true });
  await button.click();
  const copy = dialog.getByRole("button", { name: "Копировать patch" }); await copy.waitFor();
  assert(await copy.isEnabled(), "the selected untracked file has no patch");
  assert.equal(await dialog.getByText(/не входят в общий patch/).count(), 0);
  await dialog.getByText("+добавлено", { exact: false }).waitFor();
  await copy.click(); await dialog.getByText("Скопировано").waitFor();
  assert.equal(await page.evaluate(() => window.copiedPatch), expected.stdout);
  assert.equal(git("status", "--short", "--", file), statusBefore);
  await page.keyboard.press("Escape"); assert.equal(await editor.inputValue(), "Мой черновик");
  await writeFile(path.join(projectPath, file), "x".repeat(120001));
  await button.click(); await copy.waitFor();
  assert(await copy.isDisabled()); await dialog.getByText(/120 000 байт/).waitFor();

  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  const mixed = files[0], mixedPath = path.join(projectPath, mixed);
  await writeFile(mixedPath, "в индексе  \n"); git("add", "--", mixed);
  await writeFile(mixedPath, "в индексе  \nлокально без переноса");
  const worktreePatch = git("--literal-pathspecs", "diff", "--no-ext-diff", "--minimal", "--", mixed);
  const indexPatch = git("--literal-pathspecs", "diff", "--cached", "--no-ext-diff", "--minimal", "--", mixed);
  const head = git("rev-parse", "HEAD");
  await inspector.getByRole("button", { name: "Открыть изменения: " + mixed, exact: true }).click();
  await dialog.locator(".diff-lines").first().waitFor();
  assert.deepEqual(requests.at(-1), [mixed]);
  const worktree = dialog.getByRole("region", { name: "Рабочее дерево", exact: true });
  const index = dialog.getByRole("region", { name: "В индексе", exact: true });
  assert.equal(await worktree.count(), 1, "Diff hides which patch belongs to the worktree");
  assert.equal(await index.count(), 1, "Diff hides which patch belongs to the index");
  await worktree.getByText("+локально без переноса", { exact: true }).waitFor();
  await index.getByText("+в индексе", { exact: true }).waitFor();
  assert.equal(await index.getByText("+локально без переноса", { exact: true }).count(), 0);
  await capture?.(dialog.locator(".diff-viewer"), "s147-separated-git-patches");
  for (const [region, name, expectedPatch] of [[worktree, "Копировать локальный patch", worktreePatch],
    [index, "Копировать patch из индекса", indexPatch]]) {
    await region.getByRole("button", { name, exact: true }).click();
    await region.getByRole("status").getByText("Скопировано").waitFor();
    assert.equal(await page.evaluate(() => window.copiedPatch), expectedPatch);
  }
  assert.equal(git("--literal-pathspecs", "diff", "--cached", "--no-ext-diff", "--minimal", "--", mixed), indexPatch);
  assert.equal(await readFile(mixedPath, "utf8"), "в индексе  \nлокально без переноса");
  assert.equal(git("rev-parse", "HEAD"), head);
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), "Мой черновик");
}
