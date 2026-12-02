import assert from "node:assert/strict";

// Only intercepted requests: these markers are never passed to a shell.
export async function testProjectCommandPanel(page) {
  const label = "Команды проекта";
  const panel = page.getByRole("dialog", { name: label, exact: true });
  const field = panel.getByRole("textbox", { name: "Команда" });
  const launch = panel.getByRole("button", { name: "Запустить", exact: true });
  const open = async () => {
    await page.getByRole("button", { name: "Команды", exact: true }).click();
    await page.getByPlaceholder("Что сделать?").fill(label);
    await page.locator(".command-item").filter({ has: page.getByText(label, { exact: true }) }).click();
  };
  let releaseA;
  const pendingA = new Promise(resolve => { releaseA = resolve; });
  const starts = [];
  await page.route("**/api/project/command", async route => {
    const { profileId, command } = route.request().postDataJSON();
    starts.push([profileId, command]);
    if (profileId === "Alpha") await pendingA;
    await route.fulfill({ json: { result: { command, stdout: "result " + profileId, stderr: "", exitCode: 0 } } });
  });
  await open(); await field.fill("run-A"); await launch.click();
  await panel.getByRole("button", { name: "Закрыть команды проекта" }).click();
  await open();
  assert.equal(await field.inputValue(), "run-A");
  assert(await panel.getByRole("button", { name: "Выполняется…" }).isDisabled());
  assert(await panel.getByRole("button", { name: "git status --short", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  await page.locator(".project-row").filter({ hasText: "Beta" }).click();
  await open(); await field.fill("run-B"); await launch.click();
  await panel.getByText("result Beta", { exact: true }).waitFor();
  const doneA = page.waitForResponse(r => r.url().endsWith("/api/project/command") && r.request().postDataJSON().profileId === "Alpha");
  releaseA(); await doneA;
  await field.fill("future command");
  assert.equal(await panel.locator(".command-result pre").innerText(), "result Beta");
  assert.equal(await panel.locator(".command-result code").innerText(), "run-B");
  await page.keyboard.press("Escape");
  await page.locator(".project-row").filter({ hasText: "Alpha" }).click();
  await open(); await panel.getByText("result Alpha", { exact: true }).waitFor();
  assert.equal(await field.inputValue(), "run-A");
  assert.deepEqual(starts, [["Alpha", "run-A"], ["Beta", "run-B"]]);
  await page.keyboard.press("Escape");
}
