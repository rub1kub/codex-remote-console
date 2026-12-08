import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import path from "node:path";

export async function testGitBranchesZoom(page, base, dataDir, capture) {
  page.setDefaultTimeout(4500);
  await page.setViewportSize({ width: 430, height: 310 }); // 860×620 at 200% zoom.
  const projectPath = await mkdtemp(path.join(dataDir, "git-branches-zoom-"));
  const projectName = "Сверка уведомлений, развёртывания и мониторинга распределённых сервисов";
  const prefix = "customer-notification-reconciliation-and-tracking/quarterly-rollout-validation-for-distributed-services/";
  const north = prefix + "north", south = prefix + "south", upstream = "qa/" + north;
  const git = (...args) => execFileSync("git", args, { cwd: projectPath, encoding: "utf8" }).trim();
  const commit = message => git("-c", "user.name=Fixture QA", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${path.join(projectPath, "no-hooks")}`,
    "commit", "--quiet", "--allow-empty", "-m", message);
  git("init", "--quiet", "-b", north);
  commit("Common base");
  git("branch", south);
  commit("North only");
  git("switch", "--quiet", south);
  commit("South only");
  git("switch", "--quiet", north);
  git("remote", "add", "qa", path.join(projectPath, "unused-local-remote"));
  git("update-ref", `refs/remotes/${upstream}`, south);
  git("branch", `--set-upstream-to=${upstream}`, north);

  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: projectName, projectPath } });
  assert.equal(res.status(), 201);
  const { profile } = await res.json();
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    animations: false, theme: "dark", autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    if (request.type === "connect") socket.send(JSON.stringify({ type: "connection", status: "connected", profile }));
    if (request.type === "listThreads") socket.send(JSON.stringify({ type: "threads", viewId: request.viewId, result: { data: [] } }));
  }));
  await page.goto(base);
  await page.locator(".project-open").press("Enter");
  const editor = page.locator(".composer textarea"), draft = "Черновик во время просмотра Git";
  await editor.fill(draft);
  await page.keyboard.press("Control+Shift+g");
  const dialog = page.getByRole("dialog", { name: projectName }), panel = dialog.getByRole("tabpanel", { name: "Git" });
  const summary = panel.locator(".project-workbench-branches summary");
  await summary.waitFor();
  assert(await dialog.getByRole("button", { name: "Закрыть панель проекта" }).evaluate(el => el === document.activeElement));
  await page.keyboard.press("Shift+Tab");
  assert(await summary.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
  await page.keyboard.press("Enter");
  const rows = panel.locator(".project-workbench-branch-row"), current = panel.locator(".project-workbench-branch-row.current");
  await current.getByText(north, { exact: true }).waitFor();
  assert.equal(await rows.count(), 3);
  assert.equal(await current.locator("code").textContent(), "↑1 ↓1");

  const geometry = await dialog.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const body = el.querySelector(".project-workbench-body");
    const panel = body.getBoundingClientRect();
    const inside = (r, clip) => r.left >= clip.left - 1 && r.right <= clip.right + 1;
    const outOfBounds = [];
    for (const [selector, clip] of [
      [".project-workbench-head, .project-workbench-tabs, [role=tab]", bounds],
      [".project-workbench-git, .project-workbench-branches, .project-workbench-branches summary, .project-workbench-branch-row", panel],
    ]) {
      for (const element of el.querySelectorAll(selector)) if (!inside(element.getBoundingClientRect(), clip)) {
        outOfBounds.push(element.className || element.tagName.toLowerCase());
      }
    }
    const clippedText = [];
    for (const element of el.querySelectorAll(".project-workbench-branch-row :is([title], small, strong, code)")) {
      const range = document.createRange(); range.selectNodeContents(element);
      const clip = element.closest(".project-workbench-branch-row").getBoundingClientRect();
      if ([...range.getClientRects()].some(rect => !inside(rect, clip) || !inside(rect, panel))) clippedText.push(element.textContent);
    }
    return { drawer: [el.scrollLeft, el.scrollWidth - el.clientWidth], body: [body.scrollLeft, body.scrollWidth - body.clientWidth], outOfBounds, clippedText };
  });
  const fits = [...geometry.drawer, ...geometry.body].every(value => Math.abs(value) <= 1) &&
    !geometry.outOfBounds.length && !geometry.clippedText.length;
  if (!fits) await capture?.(page, "s251-git-branches-before");
  assert(fits, `Git panel clips its branches at 200%: ${JSON.stringify(geometry)}`);
  assert.equal(await current.getAttribute("aria-current"), "true");
  assert.equal(await current.getByText("Текущая", { exact: true }).count(), 1);
  assert.equal(await rows.getByText("локальная", { exact: true }).count(), 2);
  assert.equal(await rows.getByText("удалённая", { exact: true }).count(), 1);
  if (capture) {
    await current.scrollIntoViewIfNeeded();
    await capture(page, "s251-git-branches-fixed");
  }
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), draft);
  assert.equal(git("branch", "--show-current"), north);
}
