import assert from "node:assert/strict";

// Only UI intent and outgoing frames: this fixture cannot execute a command.
export async function testApprovalInput(page, base) {
  const profile = { id: "approvals", name: "Подтверждения QA", mode: "local", projectPath: "/fixture/approvals" };
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: { autoCheckAppUpdates: false, autoCheckUpdates: false, animations: false } } }));
  let checkpoints = 0, sends = 0, emit;
  const decisions = [];
  await page.route("**/api/project/checkpoint", route => {
    checkpoints++;
    return route.fulfill({ json: {} });
  });
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
      if (q.type === "respondRequest") decisions.push([q.requestId, q.result.decision]);
      if (q.type === "sendMessage") {
        sends++;
        emit({ type: "error", operation: "sendMessage", notSent: true, clientTaskId: q.clientTaskId, message: "Тест получил явную отправку" });
      }
    });
  });
  const ask = (id, command) => emit({ type: "notification", message: { id, method: "item/commandExecution/requestApproval", params: { command } } });
  const dialog = page.getByRole("dialog", { name: "Запрос подтверждения" });
  const action = name => dialog.getByRole("button", { name, exact: true });
  const editor = page.locator(".composer textarea"), draft = "Черновик без команды отправки";
  await page.goto(base);
  const project = page.locator(".project-open");
  await project.click(); await editor.fill(draft);
  ask(11, "Первое действие"); ask("11", "Второе действие");
  await dialog.getByText(/ещё 1/).waitFor();
  await action("Отклонить").focus();
  await page.keyboard.down("Enter");
  await dialog.getByText("Второе действие").waitFor();
  assert(await dialog.evaluate(el => document.activeElement === el), "a new request inherited the previous decision button");
  await page.keyboard.down("Enter");
  await dialog.getByText("Второе действие").waitFor();
  await page.keyboard.up("Enter");
  await action("Разрешить на сессию").focus(); await page.keyboard.down("Enter");
  await dialog.waitFor({ state: "detached" });
  assert(await editor.evaluate(el => document.activeElement === el));
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await editor.inputValue(), draft);
  assert.equal(checkpoints, 0); assert.equal(sends, 0);
  assert.deepEqual(decisions, [[11, "decline"], ["11", "acceptForSession"]]);

  ask("mouse-a", "Первый щелчок"); ask("mouse-b", "Отдельное решение");
  await dialog.getByText(/ещё 1/).waitFor();
  await action("Отклонить").dblclick();
  await dialog.getByText("Отдельное решение").waitFor();
  assert.deepEqual(decisions.slice(2), [["mouse-a", "decline"]]);
  await action("Разрешить").press("Enter"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual(decisions.slice(2), [["mouse-a", "decline"], ["mouse-b", "accept"]]);

  ask("stale-a", "Запрос до отключения"); ask("stale-b", "Другой старый запрос");
  await dialog.getByText(/ещё 1/).waitFor();
  emit({ type: "connection", status: "idle" });
  await dialog.waitFor({ state: "detached" });
  ask("stale-c", "Запрос после отключения");
  await page.getByRole("button", { name: "Остановить", exact: true }).click();
  assert.equal(await dialog.count(), 0);
  await project.click(); await page.getByRole("button", { name: profile.name + ". Подключено" }).waitFor();
  ask("stale-a", "Запрос новой сессии"); await dialog.getByText("Запрос новой сессии").waitFor();
  await action("Отклонить").press("Space"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual(decisions.slice(4), [["stale-a", "decline"]]);
  assert.equal(await editor.inputValue(), draft); assert.equal(sends, 0);
  await editor.press("Enter");
  await page.getByRole("alert").filter({ hasText: "Тест получил явную отправку" }).waitFor();
  assert.equal(checkpoints, 1); assert.equal(sends, 1);
}
