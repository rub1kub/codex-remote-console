import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testGitFirstCommit(page, base, dataDir) {
  page.setDefaultTimeout(4500);
  const projectPath = await mkdtemp(path.join(dataDir, "first-commit-"));
  const git = (...args) => execFileSync("git", args, { cwd: projectPath, encoding: "utf8" });
  const file = "первый файл.txt";
  await writeFile(path.join(projectPath, file), "локальный текст\n");
  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Первый коммит QA", projectPath } });
  assert(res.ok()); const { profile } = await res.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    autoCheckUpdates: false, autoCheckAppUpdates: false, animations: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
  }));
  const pushes = [];
  page.on("request", r => { if (new URL(r.url()).pathname === "/api/project/git/push") pushes.push(r); });
  const indexRequests = [], held = new Map(), focusIssues = [];
  await page.route(/\/api\/project\/git\/(?:stage|unstage)$/, async route => {
    const operation = new URL(route.request().url()).pathname.split("/").at(-1);
    indexRequests.push({ operation, paths: route.request().postDataJSON().paths });
    const pending = held.get(operation);
    if (pending) {
      held.delete(operation);
      await pending;
    }
    await route.continue();
  });
  await page.goto(base); await page.locator(".project-open").click();
  const draft = page.locator(".composer textarea");
  await draft.fill("Мой черновик");
  await page.keyboard.press("Control+Shift+g");
  const panel = page.getByRole("tabpanel", { name: "Git", exact: true });
  const workbench = page.locator(".project-workbench"), busy = page.locator('.project-workbench[aria-busy="true"]');
  await panel.getByText("Статус Git не загружен.", { exact: true }).waitFor();
  const push = panel.getByRole("button", { name: "Push", exact: true });
  assert.equal(await push.count(), 0);

  git("init", "--quiet", "-b", "main");
  git("config", "user.name", "Fixture QA"); git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false"); git("config", "core.hooksPath", path.join(projectPath, "no-hooks"));
  await panel.getByRole("button", { name: "Обновить статус Git", exact: true }).click();
  await push.waitFor();
  assert(await push.isDisabled(), "Push is available before the first commit");
  const hint = panel.getByText("Чтобы отправить ветку, сначала создайте коммит.", { exact: true });
  await hint.waitFor();
  assert.equal(await push.getAttribute("aria-describedby"), await hint.getAttribute("id"));
  const refused = await page.request.post(base + "/api/project/git/push", { data: { profileId: profile.id, expectedBranch: "main" } });
  assert(!refused.ok());
  assert.match((await refused.json()).error, /сначала создайте.*коммит/i);
  assert.equal(git("diff", "--cached", "--name-only", "-z"), "");
  const remote = await mkdtemp(path.join(dataDir, "first-commit-remote-"));
  git("init", "--quiet", "--bare", remote);
  git("remote", "add", "origin", remote);

  const selection = panel.getByLabel("Выбрать " + file, { exact: true });
  const stage = panel.getByRole("button", { name: /^В индекс(?: 1)?$/ });
  const unstage = panel.getByRole("button", { name: /^Убрать(?: 1)?$/ });
  const focusState = button => button.evaluate(el => el === document.activeElement
    ? (el.matches(":focus-visible") ? "visible focus" : "hidden focus")
    : document.activeElement?.tagName);
  async function applyWithKeyboard(button, operation, key, done) {
    let release;
    held.set(operation, new Promise(resolve => { release = resolve; }));
    try {
      const request = page.waitForRequest(r => new URL(r.url()).pathname === "/api/project/git/" + operation);
      await button.press(key);
      await request;
      await busy.waitFor();
      const pendingFocus = await focusState(button);
      if (pendingFocus !== "visible focus") focusIssues.push(operation + " pending: " + pendingFocus);
      assert(await button.isDisabled());
      await page.keyboard.press(key);
    } finally {
      held.delete(operation);
      release();
    }
    await page.getByText(done, { exact: true }).waitFor();
    await busy.waitFor({ state: "detached" });
    const returnedFocus = await focusState(button);
    if (returnedFocus !== "visible focus") focusIssues.push(operation + " complete: " + returnedFocus);
    assert(await button.isDisabled());
  }
  await selection.check();
  await applyWithKeyboard(stage, "stage", "Enter", "Добавлено в индекс: 1.");
  await page.keyboard.press("Tab");
  if (!await workbench.evaluate(el => el.contains(document.activeElement))) focusIssues.push("Tab left the modal");
  await selection.check();
  await applyWithKeyboard(unstage, "unstage", "Space", "Убрано из индекса: 1.");
  await page.keyboard.press("Escape");
  if (await panel.isVisible()) {
    focusIssues.push("Escape did not close the panel after unstaging");
    await workbench.getByRole("button", { name: "Закрыть панель проекта" }).click();
  }
  await panel.waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), "Мой черновик");
  await draft.focus(); await page.keyboard.press("Control+Shift+g");
  assert.equal(git("diff", "--cached", "--name-only", "-z"), "");
  assert.equal(await readFile(path.join(projectPath, file), "utf8"), "локальный текст\n");
  await selection.check(); await stage.click();
  assert(await push.isDisabled());
  await panel.getByRole("textbox", { name: "Сообщение коммита", exact: true }).fill("Первый коммит");
  await panel.getByRole("button", { name: "Создать коммит", exact: true }).click();
  await hint.waitFor({ state: "detached" });
  assert.equal(git("rev-list", "--count", "HEAD").trim(), "1");
  assert(await push.isEnabled());
  const confirm = panel.getByRole("alertdialog", { name: "Отправить текущую ветку?" });
  await push.click(); await confirm.waitFor();
  await panel.getByRole("button", { name: "Отмена", exact: true }).click();
  assert(await push.evaluate(el => el === document.activeElement));
  await push.press("Enter"); await confirm.waitFor();
  await page.keyboard.press("Escape"); await confirm.waitFor({ state: "detached" });
  assert(await push.evaluate(el => el === document.activeElement));

  const oid = git("rev-parse", "HEAD").trim();
  const branchSummary = panel.locator(".project-workbench-branch-summary");
  const currentBranch = panel.locator(".project-workbench-branch-row.current");
  const refresh = panel.getByRole("button", { name: "Обновить статус Git", exact: true });
  await panel.locator(".project-workbench-branches summary").click();
  await currentBranch.getByText("main", { exact: true }).waitFor();
  assert.equal(git("status", "--porcelain"), "");
  git("switch", "--quiet", "--detach", "HEAD");
  await refresh.press("Enter");
  await currentBranch.waitFor({ state: "detached" });
  assert(await push.isDisabled());
  const describedBy = await push.getAttribute("aria-describedby");
  assert(describedBy, "detached HEAD disables Push without explaining how to proceed");
  const reason = panel.locator(`[id="${describedBy}"]`);
  assert(await reason.isVisible());
  assert.match(await reason.textContent(), /создайте ветку.*переключитесь/u);
  assert.equal(await branchSummary.locator("strong").textContent(), "Вне ветки");
  assert.equal(await branchSummary.locator("span").textContent(), "Коммит " + oid.slice(0, 7));
  assert.equal(await branchSummary.locator("span").getAttribute("title"), oid);
  const refreshFocus = () => refresh.evaluate(el => document.activeElement === el ? "refresh" : document.activeElement?.tagName);
  assert.equal(await refreshFocus(), "refresh", "updating Git status lost keyboard focus");

  git("switch", "--quiet", "main");
  await refresh.press("Enter");
  await currentBranch.getByText("main", { exact: true }).waitFor();
  assert(await push.isEnabled());
  assert.equal(await reason.count(), 0);
  assert.equal(await branchSummary.locator("strong").textContent(), "main");
  assert.equal(await refreshFocus(), "refresh", "refresh focus did not survive returning to a branch");
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), "Мой черновик");
  assert.deepEqual(pushes, []);
  assert.deepEqual(indexRequests, ["stage", "unstage", "stage"].map(operation => ({ operation, paths: [file] })));
  assert.equal(git("--git-dir=" + remote, "for-each-ref").trim(), "");
  assert.deepEqual(focusIssues, []);
}
