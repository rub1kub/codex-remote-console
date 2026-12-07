import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testSecretStatus(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = {
    id: "fixture-secrets", name: "Тест хранилища", mode: "ssh",
    sshTarget: "test@example.invalid", projectPath: "/fixture",
  };
  const stored = ids => ({ secrets: { available: true, storedProfileIds: ids } });
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false, autoRefreshHistory: false,
  } } }));
  const sent = [];
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => sent.push(JSON.parse(raw).type)));

  const checks = [], writes = [], requests = new EventEmitter();
  await page.route(/\/api\/secrets(?:\/[^/?]+)?(?:\?|$)/, route => {
    if (route.request().method() !== "GET") {
      writes.push(route.request().method());
      return route.abort();
    }
    checks.push(route);
    requests.emit("check");
    if (checks.length === 1) return route.fulfill({ json: stored([profile.id]) });
  });
  const next = async number => {
    while (!checks[number - 1]) await once(requests, "check", { signal: AbortSignal.timeout(4500) });
    return checks[number - 1];
  };

  await page.goto(base);
  const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await dialog.getByRole("button", { name: "Сервер", exact: true }).click();
  const card = dialog.locator(".secret-card").filter({ has: page.getByRole("button", { name: "Статус", exact: true }) });
  const check = card.getByRole("button", { name: "Статус", exact: true });
  const remove = card.getByRole("button", { name: "Удалить", exact: true });
  await card.getByText(/^Пароль сохран[её]н$/u).waitFor();
  assert(await remove.isEnabled());

  await check.press("Enter");
  const failure = await next(2);
  const pending = {
    label: await card.getByText("Проверяю хранилище паролей…", { exact: true }).isVisible(),
    checkDisabled: await check.isDisabled(),
    removeDisabled: await remove.isDisabled(),
  };
  if (pending.checkDisabled) await page.keyboard.press("Enter");
  await failure.fulfill({ status: 503, json: { error: "Хранилище временно недоступно (тестовый ответ)" } });
  await card.getByRole("status").getByText("Не удалось проверить хранилище паролей.", { exact: true }).waitFor();
  assert.deepEqual(pending, { label: true, checkDisabled: true, removeDisabled: true });
  assert.equal(checks.length, 2, "A second Enter sent a duplicate check");
  assert.equal(await card.getByText(/^Пароль сохран[её]н$/u).count(), 0);
  assert(await remove.isDisabled());
  assert(await check.isEnabled());
  assert(await check.evaluate(el => el === document.activeElement));
  await capture?.(card, "s148-secret-status-after-503");

  await page.keyboard.press("Enter");
  await (await next(3)).fulfill({ json: stored([]) });
  await card.getByRole("status").getByText(/^Пароль не сохран[её]н$/u).waitFor();
  assert.equal(await card.getByText("Не удалось проверить хранилище паролей.").count(), 0);
  await dialog.locator(".monitor-log").getByText(/Статус хранилища паролей обновлён/).waitFor();
  assert(await remove.isDisabled());
  assert(await check.evaluate(el => el === document.activeElement));
  assert.equal(checks.length, 3);
  assert.deepEqual(writes, []);
  assert(!sent.some(type => type === "connect" || type === "sendMessage"));
}
