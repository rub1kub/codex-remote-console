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

async function checkFragmentedOutput(output, append, capture) {
  const issues = [];
  const readAfter = async (data, marker) => {
    append(data);
    await output.getByText(new RegExp(marker)).waitFor();
    return output.textContent();
  };
  const styleOf = marker => output.evaluate((element, key) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!walker.currentNode.nodeValue.includes(key)) continue;
      const style = getComputedStyle(walker.currentNode.parentElement);
      return style.color + "/" + style.fontWeight;
    }
  }, marker);
  const neutral = "До цвета", colored = "Цельный жирный красный";
  await readAfter(`${neutral}\n\x1b[1;31m${colored}\x1b[0m\nНачало разрыва\n\x1b[1;`, "Начало разрыва");
  if ((await output.textContent()).includes("[1;")) issues.push("unfinished CSI was painted");
  const brokenColor = "Метка из частей";
  const coloredText = await readAfter(`31m${brokenColor}\x1b`, brokenColor);
  if (coloredText.includes("[1;31m")) issues.push("split SGR spelling leaked");
  if (await styleOf(brokenColor) !== await styleOf(colored)) issues.push("split SGR lost style");

  const reset = "После сброса частями";
  await readAfter("\x1b[1;31mПеред сбросом\x1b", "Перед сбросом");
  const resetText = await readAfter(`[0m\n${reset}\n\x1b[0m`, reset);
  if (resetText.includes("[0m")) issues.push("split reset spelling leaked");
  if (await styleOf(reset) !== await styleOf(neutral)) issues.push("split reset did not clear style");

  await readAfter("Перед OSC\n\x1b]0;СКРЫТЫЙ", "Перед OSC");
  if ((await output.textContent()).includes("СКРЫТЫЙ")) issues.push("unfinished OSC body was painted");
  const afterBel = await readAfter(" ЗАГОЛОВОК\x07После BEL\n", "После BEL");
  if (afterBel.includes("ЗАГОЛОВОК")) issues.push("OSC suffix before BEL leaked");
  await readAfter("Перед ST\n\x1b]0;Другая строка\x1b", "Перед ST");
  const afterSt = await readAfter("\\После ST\n", "После ST");
  if (afterSt.includes("Другая строка") || afterSt.includes("\\После ST")) issues.push("split ST leaked");

  await readAfter("Перед длинным CSI\n\x1b[" + "1;".repeat(80), "Перед длинным CSI");
  const long = "После длинного CSI";
  const afterLong = await readAfter(`m${long}\n\x1b[0m`, long);
  if (afterLong.includes("1;1;1;")) issues.push("oversized CSI parameters leaked");
  if (await styleOf(long) !== await styleOf(neutral)) issues.push("oversized SGR was applied");
  assert.deepEqual(issues, []);
  await capture?.(output, "terminal-fragments");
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
  await checkFragmentedOutput(output, data => emit({ type: "terminalOutput", sessionId: opened[0][1], data }), capture);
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
  emit({ type: "terminalOutput", sessionId: opened[0][1], data: "До незакрытой строки\n\x1b]0;Только в А" });
  await output.getByText(/До незакрытой строки/).waitFor();
  await hide(); await select("Beta"); await open(); await output.getByText(/Сессия 2/).waitFor();
  assert.equal(await line.inputValue(), ""); await line.press("ArrowUp"); assert.equal(await line.inputValue(), "");
  emit({ type: "terminalOutput", sessionId: opened[0][1], data: "Старый вывод А\x07\n" });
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

export async function testTerminalViewport(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "terminal-viewport", name: "Терминал QA", projectPath: "/fixture/terminal", mode: "local" };
  const terminalRequests = [], sent = [];
  const lines = (first, last) => Array.from({ length: last - first + 1 }, (_, index) =>
    `Строка ${String(first + index).padStart(3, "0")}\n`).join("");
  let emit, id;
  const append = data => emit({ type: "terminalOutput", sessionId: id, data });
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "dark", autoCheckAppUpdates: false, autoCheckUpdates: false, animations: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => {
    emit = payload => socket.send(JSON.stringify(payload));
    socket.onMessage(raw => {
      const request = JSON.parse(raw);
      if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
      if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
      if (request.type.startsWith("terminal")) terminalRequests.push([request.type, request.sessionId]);
      if (request.type === "terminalOpen") {
        id = request.sessionId;
        append(lines(1, 90));
      }
      if (request.type === "sendMessage") sent.push(request.text);
    });
  });

  const drawer = page.getByRole("complementary", { name: "Терминал", exact: true });
  const output = drawer.getByRole("region", { name: "Вывод терминала", exact: true });
  const editor = page.locator(".composer textarea"), input = drawer.locator("input");
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const scroll = () => output.evaluate(el => ({ top: el.scrollTop, end: el.scrollHeight - el.clientHeight }));
  const afterPaint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const open = async () => {
    await page.getByRole("button", { name: "Команды", exact: true }).press("Enter");
    await page.getByPlaceholder("Что сделать?").fill("Терминал");
    await page.locator(".command-item").filter({ has: page.getByText("Терминал", { exact: true }) }).press("Enter");
    await drawer.waitFor();
    await afterPaint();
  };
  const hide = async () => {
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "detached" });
    return focused(editor);
  };
  await page.goto(base); await page.locator(".project-open").click();
  await page.getByRole("button", { name: "Терминал QA. Подключено", exact: true }).waitFor();
  await editor.fill("Черновик чата");
  await open(); await output.getByText(/Строка 090/).waitFor();
  const firstId = id;
  await input.fill("Черновик команды");
  await output.focus();
  await output.evaluate(el => { el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 2); });
  const { top: reading, end: initialEnd } = await scroll();
  assert(reading > 0 && initialEnd - reading > 50);
  await capture?.(drawer, "s256-terminal-reading");
  const returnedToEditor = await hide();
  await open();
  const reopened = await scroll();
  const retained = Math.abs(reopened.top - reading) <= 1;
  await capture?.(drawer, `s256-terminal-reopen-${retained ? "fixed" : "before"}`);
  assert(retained, `Reopening without new output lost the reading position: ${reading} → ${reopened.top}`);
  assert(returnedToEditor, "Hiding terminal output did not return focus to the composer");
  assert(await focused(output), "Opening did not focus the scrollable output");
  assert.equal(await input.inputValue(), "Черновик команды");
  await input.focus(); assert(await hide(), "Hiding the terminal command input did not restore chat focus");
  append(lines(91, 93)); await afterPaint();
  await open(); await output.getByText(/Строка 093/).waitFor();
  assert(Math.abs((await scroll()).top - reading) <= 1, "Output received while hidden moved the reader");
  assert.equal(await input.inputValue(), "Черновик команды");

  await output.press("End");
  const atTail = () => page.waitForFunction(() => {
    const el = document.querySelector(".terminal-output");
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
  });
  await atTail();
  const end = (await scroll()).end;
  await hide(); append(lines(94, 103)); await afterPaint();
  await open(); await output.getByText(/Строка 103/).waitFor(); await atTail();
  assert((await scroll()).end > end, "Tail did not grow with hidden output");

  await output.evaluate(el => { el.scrollTop = Math.floor(el.scrollTop / 2); });
  assert((await scroll()).top > 0);
  await hide();
  append(("a".repeat(999) + "\n").repeat(201) + "Метка после отсечения\n");
  await open(); await output.getByText(/Метка после отсечения/).waitFor();
  assert(!(await output.textContent()).includes("Строка 001"), "Output buffer exceeded its cap");
  assert.equal((await scroll()).top, 0, "A discarded reading position was applied to unrelated output");
  await drawer.getByRole("button", { name: "Скрыть терминал", exact: true }).click();
  await drawer.waitFor({ state: "detached" });
  assert(await focused(editor));
  assert.equal(await editor.inputValue(), "Черновик чата");
  assert.deepEqual(terminalRequests, [["terminalOpen", firstId]]);
  assert.deepEqual(sent, []);
}

export async function testTerminalSessionClose(page, base, capture) {
  page.setDefaultTimeout(4500);
  const profile = { id: "terminal-close", name: "Терминал QA", projectPath: "/fixture/terminal", mode: "local" };
  const opened = [], closed = [], written = [], sent = [];
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: {
    theme: "dark", autoCheckAppUpdates: false, autoCheckUpdates: false, animations: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    const output = data => emit({ type: "terminalOutput", sessionId: request.sessionId, data });
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: [] } });
    if (request.type === "terminalOpen") {
      opened.push(request.sessionId); output(`Началась сессия ${opened.length}\n`);
    }
    if (request.type === "terminalWrite") {
      written.push([request.sessionId, request.data]); output("Получено " + request.data);
    }
    if (request.type === "terminalClose") {
      closed.push(request.sessionId); output("Поздний вывод закрытой сессии\n");
      emit({ type: "terminalExit", sessionId: request.sessionId, code: null });
    }
    if (request.type === "sendMessage") sent.push(request.text);
  }));
  const drawer = page.getByRole("complementary", { name: "Терминал", exact: true });
  const output = drawer.getByRole("region", { name: "Вывод терминала", exact: true });
  const end = drawer.getByRole("button", { name: "Завершить сессию", exact: true });
  const start = drawer.getByRole("button", { name: "Новая сессия", exact: true });
  const editor = page.locator(".composer textarea"), line = drawer.locator("input");
  const idleMessage = "Нет активной сессии.";
  const focused = locator => locator.evaluate(el => el === document.activeElement && el.matches(":focus-visible"));
  const afterPaint = () => drawer.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  await page.goto(base); await page.locator(".project-open").click();
  await page.getByRole("button", { name: "Терминал QA. Подключено", exact: true }).waitFor();
  await editor.fill("Черновик чата");
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Терминал");
  await page.locator(".command-item").filter({ has: page.getByText("Терминал", { exact: true }) }).click();
  await output.getByText(/Началась сессия 1/).waitFor();
  await line.fill("Тестовый вывод"); await line.press("Enter");
  await output.getByText(/Получено Тестовый вывод/).waitFor();
  await line.fill("Набранная команда");

  await line.press("Shift+Tab"); // Establish keyboard focus before navigating to the header.
  await end.focus(); await page.keyboard.down("Enter"); await start.waitFor();
  const message = await output.textContent();
  await capture?.(drawer, `s240-terminal-${message === idleMessage ? "fixed" : "before"}`);
  assert.equal(message, idleMessage, "A closed terminal still says it is opening");
  assert(await focused(start), "Closing discarded keyboard focus instead of handing it to New session");
  assert(await line.isDisabled());
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter"); await afterPaint();
  assert.equal(opened.length, 1, "Held Enter opened a new session");
  assert.deepEqual(closed, [opened[0]]);
  assert.equal(await output.textContent(), idleMessage, "Late output revived a closed terminal");

  await page.keyboard.press("Enter"); await output.getByText(/Началась сессия 2/).waitFor();
  assert(await focused(end), "Starting moved keyboard focus out of the terminal");
  assert.notEqual(opened[1], opened[0]);
  assert(await line.isEnabled()); assert.equal(await line.inputValue(), "Набранная команда");
  assert.deepEqual(written, [[opened[0], "Тестовый вывод\n"]]);

  await end.dblclick(); await start.waitFor(); await afterPaint();
  assert.deepEqual(closed, opened.slice(0, 2));
  assert.equal(opened.length, 2, "Double click on Finish reopened the terminal");
  await drawer.getByRole("button", { name: "Скрыть терминал", exact: true }).click();
  await drawer.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), "Черновик чата");
  assert.deepEqual(sent, []);
}
