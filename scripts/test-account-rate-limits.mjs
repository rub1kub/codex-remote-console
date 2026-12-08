import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testAccountRateLimits(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profiles = ["А", "Б"].map((letter, index) => ({
    id: `quota-${index}`, name: `Квота ${letter}`, projectPath: `/fixture/quota-${index}`, mode: "local",
  }));
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false,
  } } }));

  let emit;
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") {
        const profile = profiles.find(item => item.id === request.profileId);
        emit({ type: "connection", status: "connecting", profile });
        emit({ type: "connection", status: "connected", profile });
      }
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    });
  });

  const reset = 1_800_000_000;
  const window = (usedPercent, windowDurationMins, resetsAt = reset) => ({ usedPercent, windowDurationMins, resetsAt });
  const sendQuota = (primary, secondary, planType = null) => {
    const rateLimits = { limitId: "codex", limitName: null, primary, secondary, credits: null, planType, rateLimitReachedType: null };
    emit({ type: "accountRateLimits", result: { rateLimits, rateLimitsByLimitId: { codex: rateLimits } } });
  };
  const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
  const rows = settings.getByText(/^Использовано [\d.]+%/);
  const card = settings.locator(".secret-card").filter({ has: page.getByText(/^Использовано [\d.]+%/) });
  async function connect(profile) {
    await page.getByRole("button", { name: `${profile.name}. Не подключено`, exact: true }).click();
    await page.getByRole("button", { name: `${profile.name}. Подключено`, exact: true }).waitFor();
  }
  async function openServer() {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await settings.getByRole("button", { name: "Сервер", exact: true }).click();
  }
  async function closeSettings() {
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });
  }
  const localReset = await page.evaluate(seconds => new Intl.DateTimeFormat("ru", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(seconds * 1000), reset);

  await page.goto(base);
  await connect(profiles[0]);
  await openServer();
  sendQuota(window(0, 300), null, "plus");
  await rows.first().waitFor();
  await capture?.(card, "s135-01-zero-percent");
  assert.match(await rows.first().textContent(), /Использовано 0%\s+за 5 ч · сброс /u, "300 minutes was not shown as a five-hour window");
  assert((await rows.first().textContent()).includes(localReset), "the reset time is not in the local timezone");

  sendQuota(window(100, 300), window(35, 1531, reset + 3600), "plus");
  await rows.filter({ hasText: "100% за 5 ч" }).waitFor();
  await rows.filter({ hasText: "35% за 1 дн. 1 ч 31 мин" }).waitFor();
  assert.equal(await rows.count(), 2);
  await capture?.(card, "s135-02-two-windows");
  await closeSettings();

  await connect(profiles[1]);
  emit({ type: "accountRateLimits", result: null, error: "fixture method unavailable" });
  await openServer();
  await settings.getByText(profiles[1].name, { exact: true }).waitFor();
  await rows.first().waitFor({ state: "detached" });
  assert.equal(await card.count(), 0, "an unavailable quota carried over from the previous profile");
  await capture?.(settings, "s135-03-unavailable");

  sendQuota(null, window(35, 1440));
  await rows.filter({ hasText: "Использовано 35% за 1 дн." }).waitFor();
  assert.equal(await rows.count(), 1);
  await capture?.(card, "s135-04-secondary-only");
  sendQuota(null, null);
  await rows.first().waitFor({ state: "detached" });
  assert.equal(await card.count(), 0, "the quota card remained without any windows");
}

// Real WebSocket and JSONL bridge. Only the local app-server is a fixture.
export async function testAccountRateLimitUpdates(page, base, dataDir, capture) {
  if (process.platform === "win32") return; // Executable fixture uses a POSIX shebang.
  page.setDefaultTimeout(4500);
  const projectPath = await mkdtemp(path.join(dataDir, "quota-updates-")), codexBin = path.join(projectPath, "fixture-cli");
  await writeFile(codexBin, `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv.includes('--version')) { console.log('codex-cli 0.145.0'); return; }
const delayed = require('node:path').basename(process.cwd()) === 'B';
const rateLimits = { limitId: 'codex', planType: delayed ? 'pro' : 'plus',
  primary: { usedPercent: 13, windowDurationMins: 300, resetsAt: 1800000000 },
  secondary: { usedPercent: delayed ? 41 : 35, windowDurationMins: 1440, resetsAt: 1800003600 },
};
const snapshot = { rateLimits, rateLimitsByLimitId: { codex: rateLimits } };
const emit = message => console.log(JSON.stringify(message));
const controlFile = 'quota-inbox.json';
let handled, pending, released = false, reads = 0;
const watcher = fs.watch('.', (_, name) => {
  if (name !== controlFile || !fs.existsSync(controlFile)) return;
  const control = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
  if (handled === control.id) return;
  handled = control.id;
  if (control.rateLimits) emit({ method: 'account/rateLimits/updated', params: { rateLimits: control.rateLimits } });
  if (control.release) {
    released = true;
    if (pending !== undefined) { emit({ id: pending, result: snapshot }); pending = undefined; }
  }
});
const stdin = require('node:readline').createInterface({ input: process.stdin });
stdin.on('close', () => watcher.close());
stdin.on('line', line => {
  const { id, method } = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'account/rateLimits/read') {
    fs.writeFileSync('quota-read-count', String(++reads));
    if (delayed && !released) pending = id;
    else emit({ id, result: snapshot });
  } else emit({ id, result: method.endsWith('/list') ? { data: [] } : {} });
});
`, { mode: 0o755 });
  const profiles = [];
  for (const id of ["A", "B"]) {
    const folder = path.join(projectPath, id);
    await mkdir(folder);
    const saved = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: `Лимиты ${id}`, projectPath: folder, codexBin } });
    assert.equal(saved.status(), 201); profiles.push((await saved.json()).profile);
  }
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "dark", autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));

  const frames = [], seen = new EventEmitter();
  page.on("websocket", ws => ws.on("framereceived", ({ payload }) => {
    frames.push(JSON.parse(payload.toString())); seen.emit("frame");
  }));
  async function waitFrame(from, predicate) {
    const signal = AbortSignal.timeout(4200);
    while (!frames.slice(from).some(predicate)) await once(seen, "frame", { signal });
  }
  let commandId = 0;
  async function control(folder, fields) {
    const stage = path.join(folder, "quota-next.json");
    await writeFile(stage, JSON.stringify({ ...fields, id: ++commandId }));
    await rename(stage, path.join(folder, "quota-inbox.json"));
  }
  async function update(profile, rateLimits) {
    const from = frames.length;
    await control(profile.projectPath, { rateLimits });
    await waitFrame(from, m => m.type === "notification" && m.message.method === "account/rateLimits/updated");
  }
  const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
  const card = dialog.locator(".secret-card").filter({ has: page.getByText(/^Лимиты аккаунта/) });
  const row = value => card.getByText(new RegExp(`Использовано ${value}%`));
  const window = (usedPercent, windowDurationMins = null, resetsAt = null) => ({ usedPercent, windowDurationMins, resetsAt });
  async function connect(profile) {
    await page.getByRole("button", { name: `${profile.name}. Не подключено`, exact: true }).click();
    await page.getByRole("button", { name: `${profile.name}. Подключено`, exact: true }).waitFor();
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await dialog.getByRole("button", { name: "Сервер", exact: true }).click();
  }
  const afterPaint = () => dialog.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  await page.goto(base); await connect(profiles[0]); await row(13).waitFor();
  assert(await row(35).isVisible());
  await update(profiles[0], { limitId: "codex", primary: window(77, 300, 1800001200), secondary: null, planType: null });
  await afterPaint();
  const updated = await row(77).isVisible();
  await capture?.(card, `s242-quota-${updated ? "fixed" : "before"}`);
  assert(updated, `Settings still shows a stale percentage after the CLI notification: ${await card.innerText()}`);
  assert(await row(35).isVisible());
  assert(await card.getByText("Лимиты аккаунта · план plus", { exact: true }).isVisible());
  await update(profiles[0], { limitId: "codex-alternate", primary: window(99, 60, 1800002200) });
  await afterPaint(); assert(await row(77).isVisible() && !await row(99).isVisible());
  assert.equal(await readFile(path.join(profiles[0].projectPath, "quota-read-count"), "utf8"), "1");

  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  await connect(profiles[1]); assert.equal(await card.count(), 0, "The old project's quota is visible before a new snapshot");
  await update(profiles[1], { limitId: null, primary: window(0), secondary: null });
  await row(0).waitFor();
  assert.equal(await row(0).innerText(), "Использовано 0% · время сброса неизвестно");
  assert.equal(await row(35).count(), 0);
  const from = frames.length;
  await control(profiles[1].projectPath, { release: true });
  await waitFrame(from, m => m.type === "accountRateLimits" && m.result?.rateLimits?.secondary?.usedPercent === 41);
  await row(41).waitFor();
  assert(await row(0).isVisible()); assert.equal(await row(13).count(), 0, "A late snapshot rolled back the live percentage");
  assert.match(await row(0).innerText(), /за 5 ч/);
  assert(await card.getByText("Лимиты аккаунта · план pro", { exact: true }).isVisible());
  assert.equal(await readFile(path.join(profiles[1].projectPath, "quota-read-count"), "utf8"), "1");
}
