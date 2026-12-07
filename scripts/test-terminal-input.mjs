import assert from "node:assert/strict";

async function checkSgrOutput(output, append, capture) {
  const sgr = params => `\u001b[${params}m`;
  const lines = [
    [["", "Контроль"], ["1;31", "Жирный красный"], ["22", "Красный обычный"], ["39", "Без цвета"]],
    [["3;4", "Наклон и линия"], ["23", "Только линия"], ["24", "Без линии"]],
    [["38;5;31", "Палитра"], ["3;32", "Зелёный наклон"], ["48;2;0;22;31", "Только фон"],
      ["38:5:31", "Цвет с двоеточием"], ["0", "Финал SGR"]],
  ];
  append(lines.map(line => line.map(([code, value]) => (code ? sgr(code) : "") + value).join(" | ")).join("\n") + "\n");
  await output.getByText(/Финал SGR/).waitFor();
  const styles = await output.evaluate((element, names) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const result = {};
    while (walker.nextNode()) {
      for (const name of names) if (walker.currentNode.nodeValue.includes(name)) {
        const css = getComputedStyle(walker.currentNode.parentElement);
        result[name] = { color: css.color, weight: css.fontWeight, style: css.fontStyle, decoration: css.textDecorationLine };
      }
    }
    return result;
  }, lines.flat().map(([, value]) => value));
  const base = styles["Контроль"], red = styles["Жирный красный"], green = styles["Зелёный наклон"];
  assert.notEqual(red.color, base.color);
  assert.notEqual(red.weight, base.weight);
  assert.deepEqual(styles["Красный обычный"], { ...base, color: red.color }, "SGR 22 did not reset weight independently");
  assert.deepEqual(styles["Без цвета"], base);
  assert.equal(styles["Наклон и линия"].style, "italic");
  assert.deepEqual(styles["Только линия"], { ...base, decoration: "underline" });
  assert.deepEqual(styles["Без линии"], base);
  assert.deepEqual(styles["Палитра"], base, "a palette index was interpreted as a basic color command");
  assert.notEqual(green.color, base.color);
  assert.equal(green.style, "italic");
  assert.deepEqual(styles["Только фон"], green, "RGB background values changed the foreground style");
  assert.deepEqual(styles["Цвет с двоеточием"], { ...base, style: "italic" });
  assert.deepEqual(styles["Финал SGR"], base);
  for (const text of lines.map(line => line.map(([, value]) => value).join(" | "))) {
    assert((await output.textContent()).includes(text), "formatting changed visible terminal text");
  }
  await capture?.(output, "s154-terminal-sgr");
}

// Each synthetic terminal only echoes markers. No shell is started.
export async function testTerminalInput(page, base, capture) {
  const profiles = ["Alpha", "Beta"].map(id => ({ id, name: id, projectPath: "/fixture/" + id, mode: "local" }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckAppUpdates: false, autoCheckUpdates: false, animations: false } } }));
  const opened = [], written = [];
  let emit, projectId;
  await page.routeWebSocket("**/ws", socket => {
    emit = value => socket.send(JSON.stringify(value));
    socket.onMessage(raw => {
      const q = JSON.parse(raw);
      if (q.type === "connect") {
        projectId = q.profileId; emit({ type: "connection", status: "connecting" });
        emit({ type: "connection", status: "connected", profile: profiles.find(p => p.id === projectId) });
      }
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: [] } });
      if (q.type === "terminalOpen") {
        opened.push([projectId, q.sessionId]);
        emit({ type: "terminalOutput", sessionId: q.sessionId, data: "Сессия " + opened.length + "\n" });
      }
      if (q.type === "terminalWrite") {
        written.push([q.sessionId, q.data]);
        emit({ type: "terminalOutput", sessionId: q.sessionId, data: "Получено " + q.data });
      }
    });
  });
  const drawer = page.getByRole("complementary", { name: "Терминал" });
  const line = drawer.locator("input"), output = drawer.locator(".terminal-output");
  const open = async () => {
    await page.getByRole("button", { name: "Команды", exact: true }).click();
    await page.getByPlaceholder("Что сделать?").fill("Терминал");
    await page.locator(".command-item").filter({ has: page.getByText("Терминал", { exact: true }) }).click();
    await drawer.waitFor();
  };
  const hide = () => drawer.getByRole("button", { name: "Скрыть терминал" }).click();
  const select = async id => {
    await page.locator(".project-open").filter({ hasText: id }).click();
    await page.getByRole("button", { name: id + ". Подключено" }).waitFor();
  };
  await page.goto(base); await select("Alpha"); await open(); await output.getByText(/Сессия 1/).waitFor();
  await checkSgrOutput(output, data => emit({ type: "terminalOutput", sessionId: opened[0][1], data }), capture);
  await line.fill("метка А"); await line.press("Enter"); await output.getByText(/Получено метка А/).waitFor();
  await line.fill("строка А"); await line.press("ArrowUp"); assert.equal(await line.inputValue(), "метка А");
  await line.press("ArrowDown"); assert.equal(await line.inputValue(), "строка А");
  async function appendLines(first, last) {
    const data = Array.from({ length: last - first + 1 }, (_, i) => "строка #" + (first + i) + "\n").join("");
    emit({ type: "terminalOutput", sessionId: opened[0][1], data });
    await output.getByText(new RegExp("строка #" + last + "\\b")).waitFor();
    await output.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  const atTail = () => page.waitForFunction(() => {
    const el = document.querySelector(".terminal-output");
    return el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
  }, null, { timeout: 3000 });
  await appendLines(1, 80); await atTail();
  await line.press("Shift+Tab");
  assert(await output.evaluate(el => el === document.activeElement));
  const reading = await output.evaluate(el => el.scrollTop = Math.floor(el.scrollTop / 3));
  await appendLines(81, 95);
  assert(Math.abs(await output.evaluate(el => el.scrollTop) - reading) <= 1, "new terminal output displaced the reader");
  await output.press("End"); await atTail();
  await appendLines(96, 110); await atTail();
  assert.equal(await line.inputValue(), "строка А");
  assert.equal(written.length, 1, "scrolling terminal output sent the draft");
  await hide(); await open();
  assert.deepEqual(opened.map(([id]) => id), ["Alpha"]);
  assert((await output.innerText()).includes("Получено метка А")); assert.equal(await line.inputValue(), "строка А");
  await hide(); await select("Beta"); await open(); await output.getByText(/Сессия 2/).waitFor();
  assert.equal(await line.inputValue(), ""); await line.press("ArrowUp"); assert.equal(await line.inputValue(), "");
  emit({ type: "terminalOutput", sessionId: opened[0][1], data: "Старый вывод А\n" });
  await line.fill("метка Б"); await line.press("Enter"); await output.getByText(/Получено метка Б/).waitFor();
  assert(!(await output.innerText()).includes("Старый вывод А"));
  assert.deepEqual(written, [[opened[0][1], "метка А\n"], [opened[1][1], "метка Б\n"]]);
  await line.fill("строка Б"); await hide(); await select("Alpha"); await open();
  await output.getByText(/Сессия 3/).waitFor();
  assert.equal(await line.inputValue(), "строка А");
  await line.press("ArrowUp"); assert.equal(await line.inputValue(), "метка А");
  await line.press("ArrowDown"); assert.equal(await line.inputValue(), "строка А");
  assert.deepEqual(opened.map(([id]) => id), ["Alpha", "Beta", "Alpha"]);
}
