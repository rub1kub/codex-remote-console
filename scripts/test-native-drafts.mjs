import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "codex-remote-drafts-"));
const data = path.join(scratch, "profiles");
const profile = { id: "fixture", mode: "local", name: "Проверка черновика", projectPath: scratch };
const threads = ["A", "B"].map(id => ({
  id, name: "Чат " + id, preview: id, cwd: scratch, createdAt: 1, updatedAt: 1, source: "cli", turns: []
}));
const key = "codex-remote-workspace-state";
let app;
async function setupWindow(page) {
  page.setDefaultTimeout(5000);
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw);
    const emit = message => socket.send(JSON.stringify(message));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: threads } });
    if (q.type === "readThread") emit({ type: "thread", viewId: q.viewId, result: { thread: threads.find(t => t.id === q.threadId) } });
  }));
  await page.reload();
  await page.locator(".project-open").click();
  const select = async id => {
    await page.locator(`[data-thread-id="${id}"] .thread-main`).click();
    await page.getByRole("heading", { name: "Чат " + id, exact: true }).waitFor();
    await page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  };
  return { page, select, editor: page.locator(".composer textarea"), origin: new URL(page.url()).origin };
}
async function open() {
  app = await electron.launch({
    args: [root, "--use-mock-keychain", "--user-data-dir=" + path.join(scratch, "browser")],
    env: { ...process.env, CODEX_REMOTE_CONSOLE_HOME: data }, timeout: 25_000
  });
  return setupWindow(await app.firstWindow());
}
async function close() {
  if (!app) return;
  const instance = app;
  let timedOut = false;
  const guard = setTimeout(() => { timedOut = true; instance.process().kill("SIGTERM"); }, 12_000);
  try { await instance.close(); } finally { clearTimeout(guard); app = undefined; }
  assert(!timedOut, "isolated Electron did not quit after its last window closed");
}
try {
  await mkdir(data);
  await writeFile(path.join(data, "profiles.json"), JSON.stringify({
    profiles: [profile], preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false }
  }));
  const first = await open();
  await first.select("A"); await first.editor.fill("Старая строка");
  await first.select("B"); await first.editor.fill("Черновик Б");
  await first.page.waitForFunction(k => {
    const stored = window.codexRemote.uiState.read(k).value ?? "";
    return stored.includes("Старая строка") && stored.includes("Черновик Б");
  }, key);
  const opened = app.waitForEvent("window");
  await first.page.evaluate(id => window.codexRemote.openWorkspace(id), profile.id);
  const other = await setupWindow(await opened);
  await other.select("B");
  await first.select("A"); await first.editor.fill("");
  await first.page.waitForFunction(k => JSON.parse(window.codexRemote.uiState.read(k).value).data.drafts["fixture:A"]?.text === "", key);
  await other.editor.fill("Черновик Б\nПоследняя строка");
  await other.page.close({ runBeforeUnload: true });
  // Quit without waiting for either the renderer debounce or the native write.
  await close();
  const second = await open();
  assert.notEqual(first.origin, second.origin, "test requires a new loopback origin");
  await second.select("B"); assert.equal(await second.editor.inputValue(), "Черновик Б\nПоследняя строка");
  await second.select("A"); assert.equal(await second.editor.inputValue(), "", "deleted draft reappeared");
  assert.equal(await second.page.evaluate(k => localStorage.getItem(k), key), null, "native drafts copied into each web origin");
  await close();
  console.log("native drafts: latest edit and clear from different windows survived cold restart");
} finally {
  try { await close(); } finally { await rm(scratch, { recursive: true, force: true, maxRetries: 5 }); }
}
