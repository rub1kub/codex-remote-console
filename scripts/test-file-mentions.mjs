import assert from "node:assert/strict";

export async function testFileMentions(page, base) {
  const profiles = ["Alpha", "Beta"].map(id => ({ id, name: id, projectPath: "/fixture/" + id, mode: "local" }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/project/checkpoint", r => r.fulfill({ json: {} }));
  let submitted;
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw), emit = value => socket.send(JSON.stringify(value));
    if (q.type === "connect") emit({ type: "connection", status: "connected", profile: profiles.find(p => p.id === q.profileId) });
    if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
    if (q.type === "sendMessage") {
      submitted = q;
      emit({ type: "error", operation: "sendMessage", clientTaskId: q.clientTaskId, notSent: true, message: "Тест получил вложение" });
    }
  }));
  // Deliberately deliver obsolete responses even when the app cancels fetch.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.heldFiles = {};
    window.fetch = (url, init) => {
      if (url !== "/api/project/files") return real(url, init);
      const { profileId, query } = JSON.parse(init.body);
      const id = profileId + ":" + query;
      return new Promise(resolve => {
        window.heldFiles[id] = { signal: init.signal, reply: (paths, status) => {
          delete window.heldFiles[id];
          resolve(Response.json({ files: paths.map(path => ({ path })) }, { status }));
        } };
      });
    };
  });
  const pending = id => page.waitForFunction(k => !!window.heldFiles[k], id);
  const reply = (id, paths, status = 200) => page.evaluate(async ([id, paths, status]) => {
    window.heldFiles[id].reply(paths, status);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, [id, paths, status]);
  const aborted = id => page.evaluate(k => window.heldFiles[k].signal?.aborted, id);
  await page.goto(base);
  const chooseProject = async id => {
    await page.locator(".project-open").filter({ hasText: id }).click();
    await page.getByRole("button", { name: id + ". Подключено" }).waitFor();
  };
  const composer = page.locator(".composer textarea"), picker = page.locator(".mention-suggest");
  await chooseProject("Alpha");
  await composer.fill("@older"); await pending("Alpha:older");
  await composer.fill("@fresh"); await pending("Alpha:fresh");
  await reply("Alpha:fresh", ["a/fresh.txt"]); await picker.getByText("a/fresh.txt").waitFor();
  assert(await aborted("Alpha:older")); await reply("Alpha:older", ["a/wrong.txt"]);
  assert.deepEqual(await picker.getByRole("button").allTextContents(), ["a/fresh.txt"]);
  await composer.fill("@same"); await pending("Alpha:same");
  await chooseProject("Beta"); await composer.fill("Проверь @same"); await pending("Beta:same");
  await reply("Beta:same", [], 403); await picker.getByText("Не удалось найти файлы.").waitFor();
  assert(await aborted("Alpha:same")); await reply("Alpha:same", ["a/wrong.txt"]);
  await picker.getByRole("button", { name: "Повторить поиск" }).click(); await pending("Beta:same");
  await reply("Beta:same", []); await picker.getByText("Файлы не найдены").waitFor();
  await composer.fill("Проверь @final"); await pending("Beta:final");
  await reply("Beta:final", ["b/final.txt"]);
  await picker.getByRole("button", { name: "b/final.txt" }).click();
  assert.equal(await composer.inputValue(), "Проверь ");
  await page.getByRole("button", { name: "Убрать вложение: b/final.txt" }).waitFor();
  const before = "🙂 Смотри ", after = " и сравни с @other позже";
  await composer.fill(before + after);
  await composer.evaluate((el, pos) => el.setSelectionRange(pos, pos), before.length);
  await page.keyboard.insertText("@middle");
  await page.waitForFunction(() => !!window.heldFiles["Beta:middle"], null, { timeout: 2500 });
  await reply("Beta:middle", ["b/middle.txt"]);
  await picker.getByRole("button", { name: "b/middle.txt" }).click();
  assert.equal(await composer.inputValue(), before + after);
  assert(await composer.evaluate((el, pos) => el === document.activeElement && el.selectionStart === pos && el.selectionEnd === pos, before.length));
  await page.keyboard.insertText("тут"); assert.equal(await composer.inputValue(), before + "тут" + after);
  await page.getByRole("button", { name: "Убрать вложение: b/middle.txt" }).click();
  await composer.fill("До @pending"); await pending("Beta:pending");
  await composer.press("Home"); await picker.waitFor({ state: "detached" });
  assert(await aborted("Beta:pending")); await reply("Beta:pending", ["b/stale.txt"]);
  assert.equal(await picker.count(), 0);
  const paths = ["Первый вариант", "Второй [пример]"].map(dir => "общая/" + dir + "/сводки/отчёт.md");
  for (const path of paths) {
    await composer.fill("Проверь @отчёт"); await pending("Beta:отчёт");
    await reply("Beta:отчёт", paths);
    await picker.getByRole("button", { name: path, exact: true }).click();
  }
  const chips = page.locator(".attachment-chip.mention");
  const names = await chips.evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-label")));
  for (const path of paths) assert(names.includes("Убрать вложение: " + path), "missing accessible path: " + path);
  const findChip = path => page.getByRole("button", { name: "Убрать вложение: " + path, exact: true });
  for (const path of paths) {
    const chip = findChip(path);
    assert((await chip.getAttribute("title")).includes(path));
    assert((await chip.innerText()).includes(path.split("/").slice(1).join("/")), "ambiguous visible label");
  }
  const unwanted = findChip(paths[0]);
  await findChip("b/final.txt").press("Tab");
  assert(await unwanted.evaluate(b => b === document.activeElement));
  assert((await unwanted.innerText()).includes(paths[0]), "keyboard focus must reveal the full path");
  await unwanted.press("Enter");
  assert.equal(await unwanted.count(), 0);
  assert(await findChip(paths[1]).evaluate(b => b === document.activeElement));
  await composer.press("Enter");
  await page.getByRole("alert").filter({ hasText: "Тест получил вложение" }).waitFor({ timeout: 5000 });
  assert.deepEqual(submitted.input.filter(i => i.type === "mention").map(i => [i.name, i.path]),
    [["final.txt", "b/final.txt"], ["отчёт.md", paths[1]]]);
}
