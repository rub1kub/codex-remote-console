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

export async function testProfileSecretHint(page, base, capture) {
  page.setDefaultTimeout(4500);
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, theme: "dark", autoCheckAppUpdates: false, autoCheckUpdates: false,
  } } }));
  const checks = [], writes = [], commands = [], requests = new EventEmitter();
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => commands.push(JSON.parse(raw).type)));
  await page.route(/\/api\/(?:profiles|secrets)(?:\/[^/?]+)?(?:\?|$)/, route => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    if (request.method() !== "GET") {
      writes.push([request.method(), endpoint]);
      return route.abort();
    }
    if (endpoint === "/api/profiles") return route.fulfill({ json: { profiles: [] } });
    if (endpoint !== "/api/secrets") return route.abort();
    checks.push(route);
    requests.emit("check");
  });
  const form = page.getByRole("dialog", { name: "Проект", exact: true });
  const open = page.locator(".sidebar").getByRole("button", { name: "Добавить проект", exact: true });
  const password = form.locator('input[type="password"]');
  const label = form.locator("label").filter({ has: page.locator('input[type="password"]') });
  const hint = label.locator("small");
  const name = form.getByPlaceholder("Мой проект"), mockName = "Синтетический проект";
  const pendingText = "Проверяю хранилище паролей…";
  const availableText = "При сохранении проекта пароль будет зашифрован на этом устройстве.";
  const unavailableText = "Защищённое хранилище недоступно. Пароль будет действовать только в этом окне.";
  const failedText = "Не удалось проверить хранилище паролей.";
  const cases = [
    ["unavailable", { json: { secrets: { available: false, storedProfileIds: [], reason: "QA fixture" } } }, unavailableText],
    ["available", { json: { secrets: { available: true, storedProfileIds: [] } } }, availableText],
    ["failed", { status: 503, json: { error: "QA fixture" } }, failedText],
  ];
  const issues = [];
  for (const [index, [caseName, response, expected]] of cases.entries()) {
    if (index === 0) await page.goto(base);
    else await page.reload();
    while (!checks[index]) await once(requests, "check", { signal: AbortSignal.timeout(4500) });
    await open.click();
    await form.getByLabel("Где работать").selectOption("ssh");
    await name.fill(mockName);
    await form.getByPlaceholder("user@example.org").press("Tab");
    assert(await password.evaluate(el => el === document.activeElement));
    assert.equal(await form.getByLabel("Пароль", { exact: true }).count(), 1);
    const pending = await hint.textContent();
    if (pending !== pendingText) issues.push(`${caseName}: confirmation not yet received, hint says «${pending}»`);
    if (index === 0) await capture?.(label, `s249-password-hint-${pending === pendingText ? "fixed" : "before"}`);

    await checks[index].fulfill(response);
    await label.getByText(expected, { exact: true }).waitFor();
    assert(await password.evaluate(el => el === document.activeElement));
    assert.equal(await name.inputValue(), mockName);
    const relation = await password.evaluate(el => {
      const description = document.getElementById(el.getAttribute("aria-describedby") ?? "");
      return { text: description?.textContent, status: description?.getAttribute("role") };
    });
    if (relation.text !== expected || relation.status !== "status") issues.push(`${caseName}: storage status is not a live description of the password field`);
    if (index === 0) await capture?.(label, "s249-password-hint-unavailable");
    await page.keyboard.press("Escape"); await form.waitFor({ state: "detached" });
  }
  assert.equal(checks.length, cases.length);
  assert.deepEqual(writes, []);
  assert(!commands.some(type => type === "connect" || type === "sendMessage"));
  assert.deepEqual(issues, []);
}
