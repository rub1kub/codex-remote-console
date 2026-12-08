import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testGitConflicts(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "git-conflict-"));
  const run = (args, input) => execFileSync("git", args, { cwd: projectPath, encoding: "utf8", input });
  const git = (...args) => run(args);
  const conflict = "Сводка конфликт.md", ordinary = "Готовое изменение.md";
  const conflictPath = path.join(projectPath, conflict);
  const sides = ["исходная строка\n", "версия слева\n", "версия справа\n"];
  await writeFile(conflictPath, sides[0]);
  await writeFile(path.join(projectPath, ordinary), "исходный файл\n");
  git("init", "--quiet", "-b", "fixture", "--template=");
  git("config", "core.hooksPath", path.join(projectPath, ".git", "no-hooks"));
  git("add", "--", conflict, ordinary);
  git("-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "Fixture base");
  const head = git("rev-parse", "HEAD");
  const hashes = sides.map(text => run(["hash-object", "-w", "--stdin"], text).trim());
  const entries = hashes.map((hash, i) => `100644 ${hash} ${i + 1}\t${conflict}\0`);
  // Create only the three unresolved index stages in the disposable repository.
  run(["update-index", "-z", "--index-info"], `0 ${"0".repeat(hashes[0].length)}\t${conflict}\0` + entries.join(""));
  await writeFile(conflictPath, "<<<<<<< LEFT\n" + sides[1] + "=======\n" + sides[2] + ">>>>>>> RIGHT\n");
  await writeFile(path.join(projectPath, ordinary), "подготовленное изменение\n");
  git("add", "--", ordinary);
  const snapshot = git("ls-files", "--stage", "-z");
  assert.match(git("status", "--porcelain=v2", "-z"), /(?:^|\x00)u UU /);

  const response = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Конфликт QA", projectPath } });
  assert.equal(response.status(), 201);
  const { profile } = await response.json();
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
  }));
  const commitRequests = [];
  await page.route("**/api/project/git/commit", route => {
    commitRequests.push(route.request().postDataJSON().message);
    return route.fulfill({ status: 409, json: { error: "Unexpected fixture commit" } });
  });
  await page.goto(base);
  await page.locator(".project-open").click();
  const editor = page.locator(".composer textarea");
  await editor.fill("Черновик вне панели Git");
  await page.keyboard.press("Control+Shift+g");
  const panel = page.getByRole("tabpanel", { name: "Git", exact: true });
  const conflictRow = panel.locator(".project-workbench-file-row").filter({ hasText: conflict });
  await conflictRow.getByText("конфликт", { exact: true }).waitFor();
  await panel.locator(".project-workbench-file-row").filter({ hasText: ordinary }).getByText("индекс", { exact: true }).waitFor();
  const textbox = panel.getByRole("textbox", { name: "Сообщение коммита", exact: true });
  const commit = panel.getByRole("button", { name: "Создать коммит", exact: true });
  const message = "Изменения после разрешения";
  await textbox.fill(message);
  const issues = [];
  const hint = panel.getByText(/Разрешите конфликты и добавьте исправленные файлы в индекс/);
  if (!await commit.isDisabled()) issues.push("Unmerged files did not block the commit");
  if (!await hint.count() || !await hint.isVisible() || await hint.getAttribute("id") !== await commit.getAttribute("aria-describedby")) {
    issues.push("The disabled commit has no visible explanation");
  }
  if (!await panel.getByText("В индексе: 1", { exact: true }).count()) issues.push("The conflict is counted as a ready-to-commit file");
  if (await conflictRow.getByText("индекс", { exact: true }).count()) issues.push("The conflict is labelled as staged");
  await conflictRow.getByRole("checkbox").check();
  if (!await panel.getByRole("button", { name: /^Убрать(?: 1)?$/ }).isDisabled()) issues.push("Unstage is offered for an unresolved file");
  // Exercise the form handler without writing anything to Git.
  await panel.locator("form.project-workbench-commit").evaluate(form => form.requestSubmit());
  assert.equal(git("ls-files", "--stage", "-z"), snapshot);

  await writeFile(conflictPath, "исправленная строка\n");
  await panel.getByRole("button", { name: "В индекс 1", exact: true }).click();
  await page.getByText("Добавлено в индекс: 1.", { exact: true }).waitFor();
  await panel.getByText("В индексе: 2", { exact: true }).waitFor();
  assert.equal(git("ls-files", "-u", "-z"), "");
  assert.equal(git("show", ":" + conflict), "исправленная строка\n");
  assert.equal(git("show", ":" + ordinary), "подготовленное изменение\n");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(await textbox.inputValue(), message);
  assert.equal(await hint.count(), 0);
  assert.equal(await commit.getAttribute("aria-describedby"), null);
  assert(await commit.isEnabled());
  await page.getByRole("button", { name: "Закрыть панель проекта", exact: true }).click();
  await panel.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), "Черновик вне панели Git");
  if (commitRequests.length) issues.push("The conflicted form sent a commit request");
  assert.deepEqual(issues, []);
}
