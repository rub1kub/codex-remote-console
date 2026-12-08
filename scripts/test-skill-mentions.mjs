import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testSkillMentions(page, base) {
  page.setDefaultTimeout(5000);
  const profiles = ["Alpha", "Beta"].map(id => ({ id, name: id, projectPath: "/fixture/" + id, mode: "local" }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  const events = new EventEmitter(), requests = [], sent = [];
  let project, emit;
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") {
        project = q.profileId;
        emit({ type: "connection", status: "connected", profile: profiles.find(p => p.id === project) });
      }
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
      if (q.type === "listSkills") { requests.push({ ...q, project }); events.emit("request"); }
      if (q.type === "sendMessage") {
        sent.push(q);
        emit({ type: "error", operation: "sendMessage", clientTaskId: q.clientTaskId, notSent: true, message: "Тест получил навык" });
      }
    });
  });
  async function request(index, owner) {
    while (!requests[index]) await once(events, "request", { signal: AbortSignal.timeout(5000) });
    assert.equal(requests[index].project, owner);
    return requests[index];
  }
  const skill = owner => ({ name: "check", path: "/fixture/" + owner + "/check/SKILL.md", description: owner, enabled: true, scope: "repo" });
  const reply = (q, skills) => emit({ type: "skills", viewId: q.viewId, result: { data: [{ cwd: "/fixture/" + q.project, errors: [], skills }] } });
  const reject = q => emit({ type: "skills", viewId: q.viewId, result: null, error: "Синтетический отказ" });
  const chooseProject = async id => {
    await page.locator(".project-open").filter({ hasText: id }).click();
    await page.getByRole("button", { name: id + ". Подключено" }).waitFor();
  };
  await page.goto(base);
  const editor = page.locator(".composer textarea"), picker = page.locator(".skill-suggest");
  await chooseProject("Alpha"); await editor.fill("@skill:check"); const a = await request(0, "Alpha");
  // Production drops replies from the previous connection: B must make
  // progress even when A never replies. Also inject A later as a stress check.
  await chooseProject("Beta"); await editor.fill("Проверь @skill:check"); const b = await request(1, "Beta");
  reply(a, [skill("Alpha")]); reject(b);
  await picker.getByText("Не удалось загрузить список навыков.").waitFor();
  assert.equal(await picker.getByText("Alpha").count(), 0);
  await picker.getByRole("button", { name: "Повторить поиск" }).click();
  const retry = await request(2, "Beta"); assert.equal(retry.forceReload, true);
  reply(b, [skill("Alpha")]); reject(retry);
  await picker.getByText("Не удалось загрузить список навыков.").waitFor();
  await editor.fill("Проверь"); await picker.waitFor({ state: "detached" });
  await editor.fill("Проверь @skill:no-match"); const reopened = await request(3, "Beta");
  reply(reopened, [skill("Beta")]); await picker.getByText("Навыки не найдены").waitFor();
  await editor.fill("Проверь  дальше");
  await editor.evaluate(el => el.setSelectionRange(8, 8)); await page.keyboard.insertText("@skill:check");
  await picker.getByRole("button", { name: "check Beta" }).waitFor();
  await editor.press("Shift+Tab");
  assert(await picker.getByRole("button", { name: "check Beta" }).evaluate(el => el === document.activeElement));
  await page.keyboard.press("Escape"); await picker.waitFor({ state: "detached" });
  assert(await editor.evaluate(el => el === document.activeElement));
  assert.equal(await editor.evaluate(el => el.selectionStart), 8 + "@skill:check".length);
  await page.keyboard.press("Backspace"); await page.keyboard.insertText("k");
  await picker.getByRole("button", { name: "check Beta" }).waitFor();
  await editor.press("Shift+Tab");
  await page.keyboard.press("Enter");
  assert(await editor.evaluate(el => el === document.activeElement));
  assert.equal(await editor.inputValue(), "Проверь  дальше");
  assert.equal(await editor.evaluate(el => el.selectionStart), 8);
  await editor.press("Enter"); await page.getByRole("alert").filter({ hasText: "Тест получил навык" }).waitFor();
  assert.equal(sent.length, 1); assert.equal(requests.length, 4);
  assert.deepEqual(sent[0].input.filter(i => i.type === "skill"), [{ type: "skill", name: "check", path: skill("Beta").path }]);
}
