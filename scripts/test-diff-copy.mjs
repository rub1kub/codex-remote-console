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
