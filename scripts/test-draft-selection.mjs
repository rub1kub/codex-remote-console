import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

export async function testDraftSelection(page, base, capture) {
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const profile = { id: "selection-qa", name: "Правка черновика", mode: "local", projectPath: "/fixture/selection" };
  const threads = ["A", "B"].map(id => ({ id, name: `Чат ${id}`, preview: "", cwd: profile.projectPath, turns: [],
    status: "idle", source: "cli", createdAt: 1, updatedAt: 1 }));
  const sends = [], events = new EventEmitter();
  let holdNext = false;
  await page.route("**/api/profiles", route => route.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", route => route.fulfill({ json: { preferences: {
    theme: "system", animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false,
  } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const request = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
    if (request.type === "connect") emit({ type: "connection", status: "connected", profile });
    if (request.type === "listThreads") emit({ type: "threads", viewId: request.viewId, result: { data: threads } });
    if (request.type === "readThread") {
      const finish = () => emit({ type: "thread", viewId: request.viewId,
        result: { thread: threads.find(thread => thread.id === request.threadId) } });
      if (holdNext) { holdNext = false; events.emit("read", finish); }
      else finish();
    }
    if (request.type === "sendMessage") sends.push(request);
  }));

  const editor = page.locator(".composer textarea"), shell = page.locator(".app-shell");
  const row = id => page.locator(`[data-thread-id="${id}"] .thread-main`);
  const historyReady = () => page.getByRole("heading", { name: "В этом чате пока нет сообщений" }).waitFor();
  const focused = () => editor.evaluate(el => el === document.activeElement);
  const selection = () => editor.evaluate(({ selectionStart, selectionEnd, selectionDirection }) =>
    [selectionStart, selectionEnd, selectionDirection]);
  const draftA = "A first alpha\nA middle bravo\nA last charlie", draftB = "B first delta\nB middle echo\nB last foxtrot";
  async function tabToEditor() {
    for (let i = 0; i < 16 && !await focused(); i++) await page.keyboard.press("Tab");
    assert(await focused(), "The current draft could not be reached by Tab");
  }
  async function select(id, delayed = false) {
    holdNext = delayed;
    const pending = delayed && once(events, "read", { signal: AbortSignal.timeout(4500) });
    await row(id).press("Enter");
    await page.getByRole("heading", { name: `Чат ${id}`, exact: true }).waitFor();
    if (pending) {
      const [finish] = await pending;
      await tabToEditor();
      finish();
    }
    await historyReady();
    await tabToEditor();
  }
  async function place(offset) {
    const [current] = await selection();
    const key = current > offset ? "ArrowLeft" : "ArrowRight";
    for (let i = 0; i < Math.abs(current - offset); i++) await page.keyboard.press(key);
    assert.deepEqual((await selection()).slice(0, 2), [offset, offset]);
  }
  const replace = (value, start, end, text) => value.slice(0, start) + text + value.slice(end);

  await page.goto(base); await page.locator(".project-open").click();
  await select("A"); await editor.fill(draftA); await place(23);
  await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
  assert(await focused()); assert.deepEqual((await selection()).slice(0, 2), [23, 23]);
  await select("B"); await editor.fill(draftB); await place(15);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  const rangeB = await selection(); assert.deepEqual(rangeB, [11, 15, "backward"]);
  await select("A");
  const caret = (await selection()).slice(0, 2);
  await page.keyboard.type("x");
  const correct = await editor.inputValue() === replace(draftA, 23, 23, "x");
  await capture?.(shell, `s229-draft-caret-${correct ? "fixed" : "before"}`);
  assert.deepEqual(caret, [23, 23], "Selecting another chat erased the first draft's caret");
  assert(correct, "Typing did not continue from the restored caret");

  const editedA = await editor.inputValue(); await place(8);
  for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowRight");
  const rangeA = await selection(); assert.deepEqual(rangeA, [8, 13, "forward"]);
  await select("B", true);
  assert.equal(await editor.inputValue(), draftB);
  assert.deepEqual(await selection(), rangeB, "Delayed history must not replace the second draft's selection");
  await page.keyboard.type("y");
  const editedB = replace(draftB, rangeB[0], rangeB[1], "y");
  assert.equal(await editor.inputValue(), editedB);
  await select("A");
  assert.deepEqual(await selection(), rangeA, "Each draft must restore its own selection and direction");
  await page.keyboard.type("z");
  assert.equal(await editor.inputValue(), replace(editedA, rangeA[0], rangeA[1], "z"));
  await capture?.(shell, "s229-draft-selection-fixed");

  await row("B").press("Enter"); await historyReady();
  await editor.click({ position: { x: 2, y: 13 } });
  assert.deepEqual((await selection()).slice(0, 2), [0, 0], "A deliberate pointer placement must beat the saved caret");
  assert.equal(await editor.inputValue(), editedB);
  assert.deepEqual(sends, []);
}
