import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import WebSocket from "ws";

export async function testProfileLiveTarget(page, base, dataDir, capture) {
  page.setDefaultTimeout(5000);
  const tmp = await mkdtemp(path.join(dataDir, "live-target-"));
  const folderA = path.join(tmp, "root-a"), folderB = path.join(tmp, "root-b");
  const codexBin = path.join(tmp, "codex-fixture");
  for (const [folder, marker] of [[folderA, "only-a.txt"], [folderB, "only-b.txt"]]) {
    await mkdir(folder);
    await writeFile(path.join(folder, marker), "Fixture\n");
  }
  await writeFile(codexBin, `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("codex-cli 0.99.0"); process.exit(0); }
const root = require("node:path").basename(process.cwd());
const thread = { id: root, name: "История " + root, cwd: process.cwd(), source: "cli", createdAt: 1, updatedAt: 1,
  turns: [{ id: "turn", status: "completed", items: [{ type: "agentMessage", id: "a", text: "Ответ из " + root }] }] };
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method } = JSON.parse(line);
  if (id == null) return;
  if (method === "turn/start") process.exit(1);
  const result = method === "thread/list" ? { data: [thread] }
    : method === "thread/read" ? { thread }
    : method === "thread/turns/list" ? { data: thread.turns }
    : method === "model/list" ? { data: [] } : {};
  console.log(JSON.stringify({ id, result }));
});
`, { mode: 0o755 });
  const name = "Смена папки QA";
  const created = await page.request.post(`${base}/api/profiles`, { data: { mode: "local", name, projectPath: folderA, codexBin } });
  assert.equal(created.status(), 201);
  const { profile } = await created.json();
  const url = `${base}/api/profiles/${profile.id}`;
  const patch = data => page.request.patch(url, { data });
  const saved = async () => (await (await page.request.get(`${base}/api/profiles`)).json()).profiles.find(item => item.id === profile.id);
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  const sent = [], primary = new EventEmitter();
  page.on("websocket", ws => {
    ws.on("framesent", ({ payload }) => {
      if (JSON.parse(payload.toString()).type === "sendMessage") sent.push(payload);
    });
    ws.on("framereceived", ({ payload }) => {
      const event = JSON.parse(payload.toString());
      if (event.type === "connection" && event.status === "idle") primary.emit("idle");
    });
  });

  const project = state => page.getByRole("button", { name: `${name}. ${state}`, exact: true });
  const connected = project("Подключено"), disconnected = project("Не подключено");
  const form = page.getByRole("dialog", { name: "Проект", exact: true });
  const folderField = form.getByPlaceholder("~/Projects/my-project");
  const edit = async opener => {
    await opener.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Изменить", exact: true }).click();
    await folderField.fill(folderB);
  };
  const submit = async () => {
    const reply = page.waitForResponse(r => r.url() === url && r.request().method() === "PATCH");
    await form.getByRole("button", { name: "Сохранить", exact: true }).press("Enter");
    return reply;
  };
  const openFiles = async (good, absent) => {
    await page.getByRole("button", { name: "Команды", exact: true }).click();
    await page.getByRole("dialog", { name: "Команды", exact: true }).getByRole("button", { name: /Файлы проекта/ }).click();
    const panel = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
    await panel.getByText(good, { exact: true }).waitFor();
    assert.equal(await panel.getByText(absent, { exact: true }).count(), 0);
    await panel.getByRole("button", { name: "Закрыть файлы проекта" }).click();
    await panel.waitFor({ state: "detached" });
  };
  await page.goto(base);
  await disconnected.click();
  await connected.waitFor();
  await page.locator(".thread-main").filter({ hasText: "История root-a" }).click();
  await page.getByText("Ответ из root-a", { exact: true }).waitFor();
  const editor = page.locator(".composer textarea"), draft = "Черновик для root-a";
  await editor.fill(draft);
  await edit(connected);
  const refused = await submit();
  assert.equal(refused.status(), 409, "saving a new root while the bridge is open must fail before changing the profile");
  await form.getByRole("alert").filter({ hasText: /сначала отключите/i }).waitFor();
  assert.equal(await folderField.inputValue(), folderB);
  assert.equal((await saved()).projectPath, folderA);
  assert(await form.getByRole("button", { name: "Сохранить", exact: true }).evaluate(el => el === document.activeElement));
  assert(await form.locator(".profile-modal").evaluate(el => {
    const body = el.getBoundingClientRect();
    return [...el.querySelectorAll(".profile-save-error, button[type=submit]")].every(control => {
      const rect = control.getBoundingClientRect();
      return rect.top >= body.top && rect.bottom <= body.bottom;
    });
  }), "the conflict message and save button should fit in the form together");
  if (capture) await capture(form, "live-profile-target-conflict");
  await page.keyboard.press("Escape"); await form.waitFor({ state: "detached" });
  assert.equal(await connected.getAttribute("aria-description"), folderA);
  assert.equal(await editor.inputValue(), draft);
  await openFiles("only-a.txt", "only-b.txt");
  assert.equal((await patch({ name: "Другое имя QA" })).status(), 200, "renaming does not require disconnecting");
  assert.equal((await saved()).name, "Другое имя QA");
  assert.equal((await patch({ name })).status(), 200);
  const disconnect = async () => {
    await Promise.all([
      once(primary, "idle", { signal: AbortSignal.timeout(5000) }).catch(cause => {
        throw new Error("The primary WebSocket did not acknowledge disconnect", { cause });
      }),
      page.getByRole("button", { name: "Отключить проект", exact: true }).press("Enter"),
    ]);
    await disconnected.waitFor();
  };

  // A second socket stands in for another window; the first UI can be disconnected.
  const other = new WebSocket(base.replace(/^http/, "ws") + "/ws");
  const exchange = (request, condition) => new Promise((resolve, reject) => {
    const onMessage = raw => {
      const payload = JSON.parse(raw);
      if (condition(payload)) { cleanup(); resolve(payload); }
    };
    const cleanup = () => { other.off("message", onMessage); clearTimeout(timeout); };
    const timeout = setTimeout(() => { cleanup(); reject(new Error("Missing fixture WebSocket response")); }, 5000);
    other.on("message", onMessage);
    other.send(JSON.stringify(request));
  });
  try {
    await once(other, "open", { signal: AbortSignal.timeout(5000) });
    await exchange({ type: "connect", profileId: profile.id, clientListsThreads: true },
      p => p.type === "connection" && p.status === "connected");
    await disconnect();
    assert.equal((await patch({ projectPath: folderB })).status(), 409, "an open bridge in another window must protect the target");
    await exchange({ type: "disconnect" }, p => p.type === "connection" && p.status === "idle");
  } finally {
    other.close();
  }
  await edit(disconnected);
  assert.equal((await submit()).status(), 200);
  await form.waitFor({ state: "detached" });
  assert.equal((await saved()).projectPath, folderB);
  await disconnected.click();
  await connected.waitFor();
  assert.equal(await connected.getAttribute("aria-description"), folderB);
  await page.locator(".thread-main").filter({ hasText: "История root-b" }).click();
  await page.getByText("Ответ из root-b", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "");
  await openFiles("only-b.txt", "only-a.txt");

  await disconnect();
  assert.equal((await patch({ projectPath: folderA })).status(), 200);
  assert.equal(await disconnected.getAttribute("aria-description"), folderB, "fixture did not leave the idle renderer with the older profile");
  await disconnected.click();
  await connected.waitFor();
  assert.equal(await connected.getAttribute("aria-description"), folderA, "connect did not reconcile the saved profile");
  await page.locator(".thread-main").filter({ hasText: "История root-a" }).click();
  await page.getByText("Ответ из root-a", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(sent, []);
}
