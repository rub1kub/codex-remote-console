import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "codex-remote-native-"));
const data = path.join(scratch, "profiles");
let app;
try {
  await mkdir(data);
  await writeFile(path.join(data, "profiles.json"), JSON.stringify({ profiles: [], preferences: { autoCheckAppUpdates: false } }));
  app = await electron.launch({
    ...(process.env.CODEX_REMOTE_TEST_EXECUTABLE ? { executablePath: process.env.CODEX_REMOTE_TEST_EXECUTABLE } : {}),
    args: [...(process.env.CODEX_REMOTE_TEST_EXECUTABLE ? [] : [root]), "--user-data-dir=" + path.join(scratch, "browser")],
    env: { ...process.env, CODEX_REMOTE_CONSOLE_HOME: data },
    timeout: 30_000
  });
  const page = await app.firstWindow();
  await page.getByRole("heading", { name: "Подключите первый проект" }).waitFor();
  assert.equal(new URL(page.url()).hostname, "127.0.0.1");
  assert((await page.request.get(new URL("/api/health", page.url()).href)).ok());
  const config = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(860, 620);
    const { contextIsolation, nodeIntegration, sandbox } = w.webContents.getLastWebPreferences();
    return { contextIsolation, nodeIntegration, sandbox };
  });
  assert.deepEqual(config, { contextIsolation: true, nodeIntegration: false, sandbox: true });
  await page.getByTitle("Настройки", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Настройки" });
  await dialog.waitFor();
  for (let i = 0; i < 18; i++) {
    await page.keyboard.press(i === 0 ? "Shift+Tab" : "Tab");
    assert(await dialog.evaluate(el => el.contains(document.activeElement)), "focus escaped settings");
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await page.getByTitle("Настройки", { exact: true }).evaluate(el => el === document.activeElement), true);
  assert.equal(await page.locator(".new-dialog-button").getAttribute("aria-label"), "Новый диалог");
  console.log("native Electron smoke: ok (" + process.platform + " " + process.arch + ")");
} finally {
  try { await app?.close(); } finally { await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
