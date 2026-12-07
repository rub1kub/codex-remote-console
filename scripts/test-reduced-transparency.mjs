import assert from "node:assert/strict";
import { paint } from "./test-control-states.mjs";

export async function testReducedTransparency(page, base, capture) {
  page.setDefaultTimeout(4500);
  let theme = "dark";
  const profile = { id: "appearance", name: "Тест темы", mode: "local", projectPath: "/fixture/theme" };
  const thread = { id: "chat", name: "Проверка оформления", cwd: profile.projectPath, createdAt: 1, updatedAt: 1, source: "cli",
    turns: Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, status: "completed", items: [
      { type: "agentMessage", id: `r${i}`, text: `Тестовая реплика ${i + 1}` },
    ] })) };
  const out = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme, animations: false, autoRefreshHistory: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.route("**/api/project/tree", r => r.fulfill({ json: { listing: { currentPath: ".", entries: [] } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw);
    out.push(request.type);
    const emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [thread] } });
    if (request.type === "readThread") emit({ type: "thread", viewId: request.viewId, result: { thread } });
  }));

  const media = await page.context().newCDPSession(page);
  async function prefer(value) {
    await media.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value }] });
    assert.equal(await page.evaluate(() => matchMedia("(prefers-reduced-transparency: reduce)").matches), value === "reduce",
      "Chromium did not apply the requested transparency preference");
  }
  const layer = locator => locator.evaluate(element => {
    const style = getComputedStyle(element);
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = style.backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return { alpha: ctx.getImageData(0, 0, 1, 1).data[3], filter: style.backdropFilter };
  });
  const solid = { alpha: 255, filter: "none" };
  const draft = "Сохранить текст при смене системного предпочтения";
  const capsule = page.locator(".composer-box"), editor = capsule.locator("textarea");
  const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
  const scrim = page.locator(".settings-backdrop");
  const files = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
  const tasks = page.getByRole("dialog", { name: "Центр задач", exact: true });
  const terminal = page.getByRole("complementary", { name: "Терминал", exact: true });
  const paletteButton = page.getByRole("button", { name: "Команды", exact: true });
  const close = async dialog => { await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" }); };

  try {
    for (const scheme of ["dark", "light"]) {
      theme = scheme;
      await page.goto(base);
      await prefer("no-preference");
      await page.locator(`.app-shell.theme-${theme}`).waitFor();
      await page.getByRole("button", { name: "Подключить «Тест темы»", exact: true }).click();
      await page.locator(".thread-main").filter({ hasText: thread.name }).click();
      await page.getByText("Тестовая реплика 8", { exact: true }).waitFor();
      await editor.fill(draft);
      await page.getByRole("button", { name: "Настройки", exact: true }).click();
      await settings.waitFor();
      const oldCapsule = await layer(capsule), oldScrim = await layer(scrim);
      for (const normal of [oldCapsule, oldScrim]) {
        assert(normal.alpha < 255 && normal.filter.includes("blur"), `${theme}: the default glass style changed`);
      }

      await prefer("reduce");
      assert.deepEqual(await layer(capsule), solid, `${theme}: reduced transparency left blur under the composer`);
      assert.deepEqual(await layer(settings.locator(".modal-head")), solid, `${theme}: settings heading still blurs`);
      assert.deepEqual(await layer(settings), solid);
      assert.deepEqual(await layer(scrim), solid, `${theme}: settings backdrop still blurs the workspace`);
      assert((await settings.getByRole("heading", { name: "Настройки", exact: true }).evaluate(paint)).contrast >= 4.5);
      if (theme === "dark") await capture?.(scrim, "s155-reduced-transparency-settings");
      await close(settings);
      assert.equal(await editor.inputValue(), draft);
      assert((await editor.evaluate(paint)).contrast >= 4.5);
      if (theme === "dark") await capture?.(capsule, "s155-reduced-transparency-composer");

      await paletteButton.click();
      assert.deepEqual(await layer(page.locator(".command-modal")), solid, `${theme}: command palette still blurs`);
      await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
      await page.locator(".command-item").filter({ hasText: "Файлы проекта" }).click();
      await files.waitFor();
      assert.deepEqual(await layer(files), solid, `${theme}: a regular panel still blurs the workspace`);
      await prefer("no-preference");
      assert.deepEqual(await layer(capsule), oldCapsule, `${theme}: changing back did not restore the normal style`);
      assert((await layer(files)).filter.includes("blur"));
      await close(files);
      assert.equal(await editor.inputValue(), draft);

      await prefer("reduce");
      await page.getByTitle("Центр задач", { exact: true }).click();
      await tasks.waitFor();
      const taskBackdrop = page.locator(".task-center-layer");
      assert.deepEqual(await layer(taskBackdrop), solid, `${theme}: the task backdrop stayed translucent`);
      await prefer("no-preference");
      assert(Math.abs((await layer(taskBackdrop)).alpha - (theme === "dark" ? 158 : 77)) <= 1,
        `${theme}: returning to normal lost the existing task backdrop tint`);
      await prefer("reduce");
      await close(tasks);
      await paletteButton.click();
      await page.getByPlaceholder("Что сделать?").fill("Терминал");
      await page.locator(".command-item").getByText("Терминал", { exact: true }).click();
      await terminal.waitFor();
      assert.deepEqual(await layer(terminal), solid);
      assert.deepEqual(await layer(page.locator(".terminal-layer")), { alpha: 0, filter: "none" },
        "The non-modal terminal covered the workspace");
      await terminal.getByRole("button", { name: "Скрыть терминал", exact: true }).click();
      assert.equal(await editor.inputValue(), draft);
    }
    assert(!out.includes("sendMessage"));
  } finally {
    await media.detach();
  }
}
