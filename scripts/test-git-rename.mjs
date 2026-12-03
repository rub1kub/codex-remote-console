import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function testGitRename(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const dir = await mkdtemp(path.join(dataDir, "rename-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  const before = "старое имя.txt", after = "новое имя.txt", neighbor = "neighbor.txt";
  await writeFile(path.join(dir, before), "rename\n");
  await writeFile(path.join(dir, neighbor), "neighbor\n");
  git("init", "--quiet"); git("add", "--", before, neighbor);
  git("-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "fixture");
  git("mv", "--", before, after);
  await writeFile(path.join(dir, neighbor), "keep staged\n");
  // 99 sorted paths followed by a rename: splitting every 100 path strings
  // would send half the rename separately and could leave a staged deletion.
  for (let i = 0; i < 99; ++i) await writeFile(path.join(dir, "a" + i + ".txt"), "new\n");
  git("add", "--", ".");
  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Git QA", projectPath: dir } });
  assert(res.ok()); const { profile } = await res.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.routeWebSocket("**/ws", () => {});
  const batches = [];
  page.on("request", r => { if (r.url().endsWith("/api/project/git/unstage")) batches.push(r.postDataJSON().paths); });
  await page.goto(base); await page.locator(".project-open").waitFor();
  await page.keyboard.press("Control+Shift+g");
  await page.getByLabel("Выбрать все", { exact: true }).check();
  await page.getByLabel("Выбрать " + neighbor, { exact: true }).uncheck();
  await page.getByRole("button", { name: "Убрать 100", exact: true }).click();
  await page.getByText("Убрано из индекса: 100.", { exact: true }).waitFor();
  assert.equal(git("diff", "--cached", "--name-only", "-z"), neighbor + "\0");
  assert.equal(git("show", ":" + before), "rename\n");
  assert.equal(await readFile(path.join(dir, after), "utf8"), "rename\n");
  assert.equal(git("show", ":" + neighbor), "keep staged\n");
  assert.deepEqual(batches.map(batch => batch.length), [99, 2]);
  assert.deepEqual(new Set(batches[1]), new Set([before, after]));
}
