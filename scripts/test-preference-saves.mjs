import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testHistoryLimit(page, url) {
  const writes = [];
  const isWrite = req => req.url().endsWith("/api/preferences") && req.method() === "PATCH";
  page.on("request", req => { if (isWrite(req)) writes.push(req.postDataJSON()); });
  const limit = page.getByRole("spinbutton", { name: "Лимит истории", exact: true });
  const open = async () => {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await page.getByRole("button", { name: "Поведение", exact: true }).click();
  };
  await page.goto(url); await open();
  await limit.fill("");
  await limit.pressSequentially("120", { delay: 100 });
  assert.equal(await limit.inputValue(), "120");
  assert.deepEqual(writes, [], "partial numbers must not be sent while typing");
  async function commit(key, expected) {
    const saved = page.waitForResponse(res => isWrite(res.request()));
    await limit.press(key);
    assert.equal((await (await saved).json()).preferences.historyLimit, expected);
  }
  await commit("Tab", 120);
  for (const invalid of ["", "9", "301", "12.5"]) {
    await limit.fill(invalid); await limit.press("Tab");
    assert.equal(await limit.getAttribute("aria-invalid"), "true");
    assert.equal(await limit.inputValue(), invalid);
  }
  assert.deepEqual(writes, [{ historyLimit: 120 }]);
  await limit.fill("10"); await commit("Enter", 10); await limit.press("Tab");
  await limit.fill("300"); await commit("Tab", 300);
  await page.reload(); await open();
  assert.equal(await limit.inputValue(), "300");
  assert.deepEqual(writes, [120, 10, 300].map(historyLimit => ({ historyLimit })));
}

export async function testPreferenceSaves(page, url) {
  let saved = { theme: "light", compactMode: false, animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false };
  const pending = [], writes = [];
  await page.route("**/api/preferences", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { preferences: saved } });
    writes.push(route.request().postDataJSON());
    pending.push(route);
  });
  const dialog = page.getByRole("dialog", { name: "Настройки" });
  const dark = dialog.getByRole("button", { name: "Темная", exact: true });
  const compact = dialog.getByRole("checkbox", { name: "Компактный режим" });
  async function open() {
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await dialog.getByRole("button", { name: "Внешний вид", exact: true }).click();
  }
  const next = async () => {
    const deadline = Date.now() + 3000;
    while (!pending.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert(pending.length, "missing preference write");
    return pending.shift();
  };
  const accept = async () => {
    const route = await next();
    saved = { ...saved, ...route.request().postDataJSON() };
    await route.fulfill({ json: { preferences: saved } });
  };
  await page.goto(url); await open();
  await dark.click();
  await (await next()).fulfill({ status: 403, json: { error: "Запись отклонена" } });
  await dialog.getByRole("alert").getByText(/Запись отклонена/).waitFor();
  assert(await page.locator(".app-shell.theme-light").isVisible());
  await dialog.getByRole("button", { name: "Повторить", exact: true }).click();
  await compact.check();
  assert(await compact.isChecked()); assert(await page.locator(".app-shell.theme-dark").isVisible());
  assert.deepEqual(writes, [{ theme: "dark" }, { theme: "dark" }]);
  await accept(); // The first snapshot still says compactMode=false.
  const later = await next();
  assert(await compact.isChecked(), "older response erased the newer compact-mode edit");
  assert.deepEqual(later.request().postDataJSON(), { compactMode: true });
  saved = { ...saved, compactMode: true };
  await later.fulfill({ json: { preferences: saved } });
  await page.reload(); await open();
  assert(await compact.isChecked()); assert(await page.locator(".app-shell.theme-dark").isVisible());
}

export async function testEnterPreferenceFailure(page, base, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 620, height: 447 });
  const profile = { id: "enter-preference", mode: "local", name: "Поведение QA", projectPath: "/fixture/enter" };
  const thread = { id: "enter-draft", name: "Черновик QA", cwd: profile.projectPath, createdAt: 1, updatedAt: 1, source: "cli", turns: [] };
  let saved = { theme: "light", enterToSend: true, animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false };
  const known = new EventEmitter(), writes = [], sends = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => {
    if (r.request().method() === "GET") return r.fulfill({ json: { preferences: saved } });
    writes.push(r.request().postDataJSON());
    known.emit("write", r);
  });
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
    if (request.type === "sendMessage") { sends.push(request.text); known.emit("send"); }
  }));
  const next = type => once(known, type, { signal: AbortSignal.timeout(4500) });
  const refuse = route => route.fulfill({ status: 403, json: { error: "Синтетический отказ сохранения." } });
  const accept = route => {
    saved = { ...saved, ...route.request().postDataJSON() };
    return route.fulfill({ json: { preferences: saved } });
  };
  const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
  const toggle = settings.getByRole("checkbox", { name: "Enter отправляет сообщение", exact: true });
  const enableHere = settings.getByRole("button", { name: "Сохранить отключение", exact: true });
  const editor = page.locator(".composer textarea"), alert = page.locator(".chat .preference-error");
  const actualNotice = alert.getByRole("alert");
  const inEditor = () => editor.evaluate(el => el === document.activeElement);
  async function openBehavior() {
    await page.keyboard.press("Control+k");
    const query = page.getByPlaceholder("Что сделать?");
    await query.fill("Настройки"); await query.press("Enter");
    await settings.getByRole("button", { name: "Поведение", exact: true }).press("Enter");
  }
  async function closeSettings() {
    await page.keyboard.press("Escape"); await settings.waitFor({ state: "detached" });
    assert(await inEditor());
  }
  async function nextWrite(control, key) {
    const pending = next("write");
    await control.press(key);
    return (await pending)[0];
  }

  await page.goto(base); await page.locator(".project-open").click(); await page.locator(".thread-main").click();
  await page.getByRole("heading", { name: "В этом чате пока нет сообщений", exact: true }).waitFor();
  const left = "Слева", right = "Справа";
  await editor.fill(left + right); await editor.evaluate((el, pos) => el.setSelectionRange(pos, pos), left.length);
  await openBehavior(); assert(await toggle.isChecked());
  const held = await nextWrite(toggle, "Space");
  assert.equal(await toggle.isChecked(), false);
  await closeSettings(); await page.keyboard.press("Enter");
  assert.equal(await editor.inputValue(), left + "\n" + right);
  assert.deepEqual(sends, []);
  await refuse(held);
  await actualNotice.waitFor();
  const notice = await actualNotice.textContent(), explains = notice.includes("Enter добавляет новую строку в этом окне");
  await capture?.(page.locator(".app-shell"), explains ? "s237-enter-after-403-fixed" : "s237-enter-after-403-before");
  assert(await inEditor());
  await page.keyboard.press("Enter");
  assert.equal(await editor.inputValue(), left + "\n\n" + right, "A rejected preference change turned Enter back into Send");
  assert(explains, "The failure should explain what Enter does in this window");
  assert.equal(saved.enterToSend, true);

  const retry = await nextWrite(alert.getByRole("button", { name: "Повторить", exact: true }), "Enter");
  await refuse(retry); await actualNotice.waitFor();
  await alert.getByRole("button", { name: "Закрыть ошибку настроек", exact: true }).click();
  await editor.focus(); await page.keyboard.press("Enter");
  assert.equal(await editor.inputValue(), left + "\n\n\n" + right, "Dismissing the warning re-enabled Enter-to-send");

  await openBehavior(); assert.equal(await toggle.isChecked(), false);
  const save = await nextWrite(enableHere, "Enter");
  await accept(save); await enableHere.waitFor({ state: "detached" });
  assert.equal(saved.enterToSend, false);
  assert.equal(await toggle.isChecked(), false);
  await closeSettings(); await page.keyboard.press("Enter");
  const draft = left + "\n\n\n\n" + right;
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sends, []);

  await openBehavior();
  const enable = await nextWrite(toggle, "Space");
  await accept(enable);
  await closeSettings(); const submitted = next("send");
  await page.keyboard.press("Enter"); await submitted;
  assert.deepEqual(sends, [draft]);
  assert.deepEqual(writes, [{ enterToSend: false }, { enterToSend: false }, { enterToSend: false }, { enterToSend: true }]);
}
