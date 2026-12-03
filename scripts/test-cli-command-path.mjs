import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testCliCommandPath(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "cli-path-"));
  const directory = path.join(projectPath, "Мои инструменты O'Neil");
  await mkdir(directory);
  const codexBin = path.join(directory, "codex qa");
  await writeFile(codexBin, "#!/bin/sh\nprintf '%s\\n' 'fixture CLI' \"$@\"\n", { mode: 0o755 });
  const created = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Проверка CLI", projectPath, codexBin } });
  assert(created.ok()); const { profile } = await created.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  let sends = 0, executions = 0;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    if (q.type === "sendMessage") sends++;
  }));
  page.on("request", r => { if (new URL(r.url()).pathname === "/api/project/command") executions++; });
  await page.goto(base); await page.locator(".project-open").click();
  await page.getByRole("button", { name: "Проверка CLI. Подключено" }).waitFor();
  const panel = page.getByRole("dialog", { name: "Команды проекта", exact: true });
  for (const [i, [entry, args]] of [
    ["Флаги Codex", ["features", "list"]], ["/features", ["features", "list"]],
    ["Диагностика Codex", ["doctor", "--summary", "--ascii"]], ["/doctor", ["doctor", "--summary", "--ascii"]]
  ].entries()) {
    if (entry.startsWith("/")) {
      const editor = page.locator(".composer textarea"); await editor.fill(entry); await editor.press("Enter");
    } else {
      await page.getByRole("button", { name: "Команды", exact: true }).click();
      await page.getByPlaceholder("Что сделать?").fill(entry);
      await page.locator(".command-item").filter({ has: page.getByText(entry, { exact: true }) }).click();
    }
    await panel.waitFor(); assert.equal(executions, i, "opening a preset executed it without confirmation");
    const response = page.waitForResponse("**/api/project/command");
    await panel.getByRole("button", { name: "Запустить", exact: true }).click();
    const { result } = await (await response).json();
    assert.equal(result.exitCode, 0, entry + " did not launch the configured executable");
    assert.equal(result.stdout, ["fixture CLI", ...args, ""].join("\n"));
    await panel.getByText(/fixture CLI/).waitFor();
    await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  }
  const command = "printf '<%s>\\n' 'A  B\tC'\nprintf '[%s]' конец\\ ";
  const expected = "<A  B\tC>\n[конец ]";
  const field = panel.getByRole("textbox", { name: "Команда" });
  for (const [i, entry] of ["/cmd", "/commands", "панель"].entries()) {
    const composer = page.locator(".composer textarea");
    await composer.fill(entry === "панель" ? "/commands" : entry + " " + command);
    await composer.press("Enter");
    if (entry === "панель") await field.fill(command);
    assert.equal(await field.inputValue(), command, entry + ": command changed before review");
    assert.equal(executions, 4 + i);
    const response = page.waitForResponse("**/api/project/command");
    await panel.getByRole("button", { name: "Запустить", exact: true }).click();
    const reply = await response, { result } = await reply.json();
    assert.equal(reply.request().postDataJSON().command, command);
    assert.equal(result.exitCode, 0); assert.equal(result.stdout, expected);
    await panel.locator(".command-result pre").waitFor();
    assert.equal(await panel.locator(".command-result code").innerText(), command);
    await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  }
  assert.equal(executions, 7); assert.equal(sends, 0);
  for (const [invalid, message] of [
    [" \n\t ", "Команда пустая."], [":\0", "Команда содержит недопустимый символ."],
    [":" + " ".repeat(4000), "Команда слишком длинная."]
  ]) {
    const reply = await page.request.post(base + "/api/project/command", { data: { profileId: profile.id, command: invalid } });
    assert(!reply.ok()); assert.equal((await reply.json()).error, message);
  }
}
