import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testDiffCopy(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "copy-patch-"));
  const git = (...args) => execFileSync("git", args, { cwd: projectPath, encoding: "utf8" });
  const tracked = path.join(projectPath, "tracked.txt");
  await writeFile(tracked, "baseline\n"); git("init", "--quiet"); git("add", "tracked.txt");
  git("-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "fixture");
  await writeFile(tracked, "пробелы в конце  \n"); await writeFile(path.join(projectPath, "new.txt"), "untracked\n");
  const raw = git("diff", "--no-ext-diff", "--minimal", "--", ".");
  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Изменения QA", projectPath } });
  assert(res.ok()); const { profile } = await res.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", () => {});
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    window.copyAttempts = 0; window.clipText = "прежнее значение";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: text => new Promise((resolve, reject) => {
        window.copyAttempts++;
        window.settleCopy = allow => {
          if (!allow) return reject(new DOMException("Test refusal", "NotAllowedError"));
          window.clipText = text; resolve();
        };
      })
    } });
  });
  const dialog = page.getByRole("dialog", { name: "Изменения" });
  const copy = dialog.getByRole("button", { name: "Копировать patch" });
  const retry = dialog.getByRole("button", { name: "Повторить копирование patch" });
  const open = async () => {
    await page.keyboard.press("Control+k"); await page.getByPlaceholder("Что сделать?").fill("Изменения");
    await page.locator(".command-item:not(:disabled)").filter({ hasText: "открыть встроенный diff" }).click();
    await copy.waitFor();
  };
  await page.goto(base); await page.locator(".project-open").waitFor(); await open();
  assert((await dialog.locator("pre").textContent()).includes(" M tracked.txt"));
  const scopeNote = dialog.getByText(/не входят в общий patch/);
  assert(await scopeNote.isVisible(), "mixed status must explain which files won't be copied");
  assert.equal(await copy.getAttribute("aria-describedby"), await scopeNote.getAttribute("id"));
  await copy.press("Enter"); await dialog.getByText("Копирую…").waitFor(); await copy.press("Enter");
  assert.equal(await page.evaluate(() => window.copyAttempts), 1);
  await page.evaluate(() => window.settleCopy(false)); await dialog.getByRole("status").getByText("Буфер недоступен").waitFor();
  assert(await retry.evaluate(el => el === document.activeElement));
  assert.equal(await page.evaluate(() => window.clipText), "прежнее значение");
  await retry.press("Enter"); await dialog.getByText("Копирую…").waitFor(); await page.evaluate(() => window.settleCopy(true));
  await dialog.getByRole("status").getByText("Скопировано").waitFor();
  const copied = await page.evaluate(() => window.clipText); assert.equal(copied, raw);
  execFileSync("git", ["apply", "--reverse", "--check", "-"], { cwd: projectPath, input: copied });
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  await writeFile(tracked, "baseline\n"); await open();
  assert(await copy.isDisabled()); assert((await dialog.locator("pre").textContent()).includes("?? new.txt"));
  await scopeNote.waitFor();
  assert.equal(await dialog.getByText("Скопировано").count(), 0); assert.deepEqual(errors, []);
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  git("add", "new.txt"); await open();
  assert(await copy.isEnabled()); assert.equal(await scopeNote.count(), 0);
  assert.equal(await copy.getAttribute("aria-describedby"), null);
}

export async function testDiffKeyboard(page, base, dataDir, capture) {
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const projectPath = await mkdtemp(path.join(dataDir, "diff-keyboard-"));
  const name = "wide.txt", tracked = path.join(projectPath, name);
  const git = (...args) => execFileSync("git", args, { cwd: projectPath, encoding: "utf8" });
  await writeFile(tracked, "baseline\n");
  git("init", "--quiet"); git("add", name);
  git("-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "fixture");
  const start = "START_S222", end = "END_S222", last = "Последнее добавление S222";
  const changed = ["baseline", ...Array.from({ length: 42 }, (_, i) => `added line ${i + 1}`),
    start + "x".repeat(240) + end, last, ""].join("\n");
  await writeFile(tracked, changed);
  const raw = git("diff", "--no-ext-diff", "--", name);
  const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Фокус патча QA", projectPath } });
  assert.equal(saved.status(), 201);
  const { profile } = await saved.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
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
  const editor = page.locator(".composer textarea"), draft = "Черновик перед Git Diff";
  await editor.fill(draft);
  await editor.press("Home");
  await editor.press("Control+k");
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.getByRole("dialog", { name: "Команды", exact: true }).getByRole("button", { name: /Файлы проекта/ }).click();
  const files = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  await files.getByRole("button", { name, exact: true }).press("Enter");
  const opener = files.getByRole("button", { name: "Diff", exact: true });
  // Effective CSS viewport of an 860×620 Electron window at 200%.
  await page.setViewportSize({ width: 430, height: 310 });
  await opener.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Изменения", exact: true });
  const close = dialog.getByRole("button", { name: "Закрыть изменения" });
  const copy = dialog.getByRole("button", { name: "Копировать patch", exact: true });
  const patch = dialog.locator(".diff-lines");
  await patch.waitFor();
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  await page.keyboard.press("Tab"); assert(await focused(close));
  await page.keyboard.press("Tab"); assert(await focused(copy));
  await page.keyboard.press("Tab");
  const patchFocused = await patch.evaluate(el => el === document.activeElement && el.matches(":focus-visible"));
  if (!patchFocused) await capture?.(dialog, "s222-diff-keyboard-before");
  assert(patchFocused, "Tab cycles from Copy to Close and skips the scrollable patch");
  assert.equal(await patch.getAttribute("aria-label"), "Патч: Рабочее дерево");

  const visible = marker => patch.getByText(marker).evaluate((code, marker) => {
    const node = code.firstChild, offset = node.textContent.indexOf(marker);
    const text = document.createRange();
    text.setStart(node, offset); text.setEnd(node, offset + marker.length);
    const bounds = text.getBoundingClientRect();
    return [code.closest(".diff-lines"), code.closest(".profile-modal")].every(clip => {
      const box = clip.getBoundingClientRect();
      const left = box.left + clip.clientLeft, top = box.top + clip.clientTop;
      return bounds.left >= left - 1 && bounds.right <= left + clip.clientWidth + 1
        && bounds.top >= top - 1 && bounds.bottom <= top + clip.clientHeight + 1;
    });
  }, marker);
  const scrolled = axis => page.waitForFunction(axis => {
    const el = document.querySelector(".diff-lines");
    const amount = axis === "x" ? el.scrollLeft : el.scrollTop;
    const limit = axis === "x" ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    return limit > 0 && amount >= limit - 1;
  }, axis);
  await page.keyboard.press("End"); await scrolled("y");
  assert(await visible(start), "The start of the wide line is not visible at the bottom of the patch");
  assert(await visible(last), "The end of the patch is clipped by the outer dialog");
  await capture?.(dialog, "s222-diff-keyboard-bottom");
  for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowRight");
  await scrolled("x");
  assert(await visible(end), "The end of the long line is not readable after scrolling right");
  await capture?.(dialog, "s222-diff-keyboard-right");

  await page.keyboard.press("Tab"); assert(await focused(close), "Tab must stay in the top dialog");
  await page.keyboard.press("Shift+Tab"); assert(await focused(patch));
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert(await focused(opener), "Closing Diff must restore focus to the file preview opener");
  await page.keyboard.press("Escape"); await files.waitFor({ state: "detached" });
  assert(await focused(editor));
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await editor.evaluate(el => el.selectionStart), 0);
  assert.equal(git("diff", "--no-ext-diff", "--", name), raw);
  assert.deepEqual(sends, []);
}
