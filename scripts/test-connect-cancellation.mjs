import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Real loopback backend and bridge, with two disposable local app-servers.
export async function testConnectCancellation(page, base, dataDir, capture) {
  if (process.platform === "win32") return; // This fixture uses a POSIX shebang and signals.
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ colorScheme: "dark" });
  const projectPath = await mkdtemp(path.join(dataDir, "connect-cancel-"));
  const codexBin = path.join(projectPath, "fixture-cli");
  await writeFile(codexBin, `#!/usr/bin/env node
const { existsSync, writeFileSync } = require("node:fs");
if (process.argv.includes("--version")) {
  if (existsSync("slow-version")) {
    process.on("SIGTERM", () => { writeFileSync("version-disposed", String(process.pid)); process.exit(0); });
    writeFileSync("version-started", String(process.pid));
    setTimeout(() => process.exit(1), 10_000);
  } else console.log("codex-cli 0.99.0");
  return;
}
const { basename } = require("node:path");
const waiting = basename(process.cwd()) === "A";
const thread = { id: "history-b", name: "История Б", cwd: process.cwd(), source: "cli", createdAt: 1, updatedAt: 1 };
const turns = [{ id: "b-turn", status: "completed", items: [{ id: "b-reply", type: "agentMessage", text: "Ответ только из Б" }] }];
process.on("SIGTERM", () => { writeFileSync("disposed", String(process.pid)); process.exit(0); });
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method } = JSON.parse(line);
  if (id == null) return;
  if (waiting && method === "initialize") { writeFileSync("initializing", String(process.pid)); return; }
  const result = method === "thread/list" ? { data: [thread] }
    : method === "thread/read" ? { thread: { ...thread, turns } }
    : method === "thread/turns/list" ? { data: turns }
    : method.endsWith("/list") ? { data: [] } : {};
  console.log(JSON.stringify({ id, result }));
});
`, { mode: 0o755 });
  const profiles = [];
  for (const [id, name] of [["A", "Медленный А"], ["B", "Следующий Б"]]) {
    const folder = path.join(projectPath, id);
    await mkdir(folder);
    const created = await page.request.post(base + "/api/profiles", { data: { mode: "local", name, projectPath: folder, codexBin } });
    assert.equal(created.status(), 201);
    profiles.push((await created.json()).profile);
  }
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    theme: "system", autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const commands = [], replies = [];
  page.on("websocket", ws => {
    ws.on("framesent", ({ payload }) => commands.push(JSON.parse(payload.toString())));
    ws.on("framereceived", ({ payload }) => replies.push(JSON.parse(payload.toString())));
  });
  async function marker(name) {
    const file = path.join(projectPath, "A", name);
    for (let attempt = 0; attempt < 100; attempt++) {
      try { return await readFile(file, "utf8"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      await delay(25);
    }
    throw new Error(`The synthetic app-server did not write ${name}`);
  }
  const [a, b] = profiles;
  const row = (profile, status) => page.getByRole("button", { name: `${profile.name}. ${status}`, exact: true });
  const focused = locator => locator.evaluate(el => el === document.activeElement && el.matches(":focus-visible"));
  const pending = page.getByRole("heading", { name: "Подключаемся к проекту", exact: true });
  const cancel = page.getByRole("button", { name: "Отменить подключение", exact: true });
  const welcome = page.locator(".welcome");

  await page.goto(base);
  await row(a, "Не подключено").focus();
  await page.keyboard.down("Enter");
  let pid;
  try {
    await pending.waitFor();
    pid = await marker("initializing");
    const visible = await cancel.isVisible();
    await capture?.(welcome, `s211-01-connecting-${visible ? "fixed" : "before"}`);
    assert(visible, "First connection has no visible Cancel action while initialize is pending");
    assert(await focused(cancel), "Starting with Enter lost focus instead of handing it to Cancel");
    await page.keyboard.down("Enter"); // Key repeat must not immediately undo Connect.
    assert(await cancel.isVisible());
  } finally { await page.keyboard.up("Enter"); }

  await page.keyboard.down("Enter");
  try {
    const reconnect = page.getByRole("button", { name: `Подключить «${a.name}»`, exact: true });
    await reconnect.waitFor();
    assert(await focused(reconnect), "Cancelling lost focus instead of leaving it on Connect");
    await page.keyboard.down("Enter"); // Key repeat must not restart the cancelled connection.
    assert(await reconnect.isVisible());
  } finally { await page.keyboard.up("Enter"); }
  assert.equal(await marker("disposed"), pid, "Cancellation did not stop the waiting local CLI");
  await row(a, "Не подключено").waitFor();
  await capture?.(welcome, "s211-02-after-cancel");

  await writeFile(path.join(projectPath, "A", "slow-version"), "");
  await page.getByRole("button", { name: `Подключить «${a.name}»`, exact: true }).press("Enter");
  const versionPid = await marker("version-started");
  await cancel.click();
  assert.equal(await marker("version-disposed"), versionPid, "Cancellation did not stop the local --version process");
  await row(b, "Не подключено").press("Enter");
  await row(b, "Подключено").waitFor();
  await page.locator(".thread-main").filter({ hasText: "История Б" }).press("Enter");
  try { await page.getByText("Ответ только из Б", { exact: true }).waitFor(); }
  catch {
    assert.fail(`Could not read the second fixture: ${await page.locator(".chat-title").innerText()} ${await page.locator(".messages").innerText()} ${JSON.stringify(commands.map(q => q.type))} ${JSON.stringify(replies.filter(q => ["thread", "error"].includes(q.type)))}`);
  }
  await row(a, "Не подключено").waitFor();
  assert.equal(await page.locator(".error-banner").count(), 0);
  assert.deepEqual(commands.filter(q => ["connect", "disconnect", "sendMessage"].includes(q.type)).map(q => q.profileId ?? q.type),
    [a.id, "disconnect", a.id, "disconnect", b.id]);
  assert(!replies.some(q => q.type === "connection" && q.status === "connected" && q.profile?.id === a.id));
}
