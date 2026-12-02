import assert from "node:assert/strict";

export async function testTransportRecovery(page, base) {
  const profile = { id: "transport", name: "Связь QA", mode: "local", projectPath: "/fixture/transport" };
  const thread = { id: "history-a", name: "Учебная история", cwd: profile.projectPath, updatedAt: 10, createdAt: 10, source: "cli" };
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  let acceptSocket, acceptProject, firstBackend, emit, number = 0, sends = 0, connects = 0;
  const secondHandshake = new Promise(resolve => { acceptSocket = resolve; });
  const projectReady = new Promise(resolve => { acceptProject = resolve; });
  await page.routeWebSocket("**/ws", async route => {
    const n = ++number;
    if (n === 2) await secondHandshake;
    emit = value => route.send(JSON.stringify(value));
    const reply = emit;
    // Both handshakes and the close go through the running loopback backend.
    // Intercept project commands here: do not start a CLI or model session.
    route.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") {
        connects++;
        reply({ type: "connection", status: n === 1 ? "connected" : "connecting", profile });
        if (n === 2) projectReady.then(() => reply({ type: "connection", status: "connected", profile }));
      }
      if (q.type === "listThreads") reply({ type: "threads", viewId: q.viewId, result: { data: [thread] } });
      if (q.type === "readThread") reply({ type: "thread", viewId: q.viewId, result: { thread: { ...thread, turns: [] } } });
      if (q.type === "sendMessage") sends++;
    });
    const backend = route.connectToServer();
    if (n === 1) firstBackend = backend;
  });
  await page.goto(base);
  const editor = page.locator(".composer textarea");
  await page.getByRole("button", { name: "Подключить «Связь QA»" }).click();
  await page.locator(".thread-main").filter({ hasText: thread.name }).click();
  await page.locator(".chat-title h1", { hasText: thread.name }).waitFor();
  const draft = "Не отправлять этот черновик";
  await editor.fill(draft);
  const banner = page.locator(".reconnect-banner");
  try {
    await firstBackend.close({ code: 4001, reason: "fixture disconnect" });
    await banner.getByText("Восстанавливаем связь с приложением. Отправка пока недоступна.").waitFor();
    assert(await editor.isDisabled()); assert.equal(await editor.inputValue(), draft);
  } finally { acceptSocket(); }
  await banner.getByText("Локальная связь восстановлена. Подключаем проект заново…").waitFor();
  assert(await editor.isDisabled());
  acceptProject();
  await banner.waitFor({ state: "detached" });
  await page.locator(".chat-title h1", { hasText: thread.name }).waitFor();
  assert(await editor.isEnabled()); assert.equal(await editor.inputValue(), draft);
  assert.equal(connects, 2); assert.equal(sends, 0);
  // An app-server disconnect with a working local socket is a distinct state.
  emit({ type: "connection", status: "idle" });
  await banner.getByText(/Соединение потеряно/).waitFor();
  await banner.getByRole("button", { name: "Остановить" }).click(); await banner.waitFor({ state: "detached" });
}
