import assert from "node:assert/strict";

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
