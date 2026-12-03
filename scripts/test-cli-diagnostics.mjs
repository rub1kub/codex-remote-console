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
    ["missing", null, "fail", /не установлен/i],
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
