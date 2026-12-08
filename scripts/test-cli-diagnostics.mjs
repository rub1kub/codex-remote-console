import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testCliDiagnostics(page, base, dataDir) {
  const projectPath = await mkdtemp(path.join(dataDir, "cli-diagnostics-"));
  const codexBin = path.join(projectPath, "fixture-cli");
  const created = await page.request.post(base + "/api/profiles", { data: {
    mode: "local", name: "Проверка версии", projectPath, codexBin
  } });
  assert(created.ok());
  const { profile } = await created.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  const issues = [];
  for (const [label, script, expected, reason] of [
    ["missing", null, "fail", /Команда Codex/i],
    ["version failure", "echo 'codex-cli 9.9.9'; echo 'fixture failure' >&2; exit 7", "fail", /--version.*7/],
    ["other dependency", "echo 'Missing optional dependency ordinary-library' >&2; exit 1", "fail", /--version.*1/],
    ["platform package", "echo 'Missing optional dependency @openai/codex-linux-x64' >&2; exit 1", "fail", /--version.*1/],
    ["working", "echo 'codex-cli 0.1.0'", "ok", /codex-cli 0\.1\.0/]
  ]) {
    if (script) await writeFile(codexBin, "#!/bin/sh\n" + script + "\n", { mode: 0o755 });
    const response = await page.request.post(base + "/api/project/health", { data: { profileId: profile.id } });
    assert(response.ok());
    const { health } = await response.json();
    const cli = health.diagnostics.find(d => d.id === "codex");
    if (cli?.status !== expected || !reason.test(cli?.detail ?? "")) issues.push(label + ": wrong CLI health status or explanation");
    if (label === "working") continue; // This fixture implements --version, not an app-server.
    await page.goto(base);
    await page.locator(".project-open").click();
    const card = page.locator(".bootstrap-card p");
    const banner = page.locator(".error-banner [role=alert]");
    await card.waitFor(); await banner.waitFor();
    const message = await card.innerText();
    const expectedReason = label === "missing" ? /не найден/i : label === "platform package" ? /платформенный пакет/i : /--version/;
    if (!expectedReason.test(message) || !message.includes("на этом компьютере")) issues.push(label + ": incorrect preflight reason");
    if ((await banner.innerText()) !== message) issues.push(label + ": banner contradicts preflight");
  }
  assert.deepEqual(issues, []);
}

export async function testCliCommandRecovery(page, base, dataDir, capture) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "cli-command-recovery-"));
  const missing = path.join(projectPath, "missing codex"), executable = path.join(projectPath, "рабочий codex");
  await writeFile(executable, `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("codex-cli 0.99.0"); process.exit(0); }
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method } = JSON.parse(line);
  if (id == null) return;
  if (method === "turn/start") process.exit(1);
  console.log(JSON.stringify({ id, result: method.endsWith("/list") ? { data: [] } : {} }));
});
`, { mode: 0o755 });
  const name = "Путь к Codex QA";
  const api = `${base}/api/profiles`;
  const create = async (label, codexBin) => {
    const r = await page.request.post(api, { data: { mode: "local", name: label, projectPath, codexBin } });
    assert.equal(r.status(), 201); return (await r.json()).profile;
  };
  const profile = await create(name, missing);
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const calls = [];
  page.on("websocket", ws => ws.on("framesent", ({ payload }) => calls.push(JSON.parse(payload.toString()).type)));
  const row = (label, state) => page.getByRole("button", { name: `${label}. ${state}`, exact: true });
  const card = page.locator(".bootstrap-card"), banner = page.locator(".error-banner [role=alert]");
  const change = { name: "Изменить команду Codex", exact: true };
  const form = page.getByRole("dialog", { name: "Проект", exact: true });
  const command = form.getByLabel("Команда Codex", { exact: true });
  const focusIsOn = locator => locator.evaluate(el => el === document.activeElement);

  await page.goto(base);
  await row(name, "Не подключено").click();
  await banner.waitFor(); await card.waitFor();
  assert.match(await banner.innerText(), /Команда Codex/i, "a missing override should point to the project setting");
  assert.equal(await card.locator("p").innerText(), await banner.innerText());
  assert.equal(await card.getByRole("button", { name: /установить/i }).count(), 0);
  const edit = card.getByRole("button", change);
  for (const hover of [false, true]) {
    if (hover) await edit.hover();
    assert(await edit.evaluate(el => getComputedStyle(el.querySelector("svg")).color === getComputedStyle(el).color),
      "the icon must use the button label color");
  }
  if (capture) await capture(card, "cli-configured-command-missing");
  await edit.press("Enter");
  await command.waitFor();
  assert(await focusIsOn(command));
  assert.equal(await command.inputValue(), missing);
  await page.keyboard.press("Escape"); await form.waitFor({ state: "detached" });
  assert(await focusIsOn(edit));

  await page.getByRole("button", { name: "Настройки", exact: true }).first().click();
  const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
  await settings.getByRole("button", { name: "Codex", exact: true }).click();
  await settings.getByRole("button", change).press("Enter");
  await settings.waitFor({ state: "detached" });
  await command.waitFor(); assert(await focusIsOn(command));
  await command.fill(executable);
  const pending = page.waitForResponse(r => r.url() === `${api}/${profile.id}` && r.request().method() === "PATCH");
  await form.getByRole("button", { name: "Сохранить", exact: true }).press("Enter");
  const saved = await pending;
  assert.equal(saved.status(), 200); assert.equal((await saved.json()).profile.codexBin, executable);
  await form.waitFor({ state: "detached" });
  await card.waitFor({ state: "detached" });
  await page.getByRole("button", { name: `Подключить «${name}»`, exact: true }).press("Enter");
  await row(name, "Подключено").waitFor();
  assert.equal(calls.filter(type => type === "connect").length, 2);
  assert(!calls.some(type => type === "updateCodexCli" || type === "sendMessage"));

  // Keep the user's PATH out of this case: verify the normal install action
  // against an explicitly missing default executable on synthetic transport.
  const normal = await create("Обычная команда Codex QA", "codex");
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    if (request.type !== "connect") return;
    const emit = payload => socket.send(JSON.stringify(payload));
    const message = "Codex CLI не найден на этом компьютере.";
    emit({ type: "codexCli", phase: "checked", profileId: normal.id, result: { missing: true, message } });
    emit({ type: "connection", status: "idle" });
    emit({ type: "error", operation: "connect", message });
  }));
  await page.reload();
  await row(normal.name, "Не подключено").click();
  await card.getByRole("button", { name: "Установить Codex", exact: true }).waitFor();
  assert.equal(await card.getByRole("button", change).count(), 0);
}
