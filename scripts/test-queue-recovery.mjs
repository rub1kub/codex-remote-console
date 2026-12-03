import assert from "node:assert/strict";

// The harness has two synthetic projects and drives the shipped composer.
export async function testQueueRecovery({ page, composer, take, emit, row, respond, turns, requests }) {
  const send = page.locator(".composer .send-button:not(.queue):not(.stop)");
  const queue = page.locator(".composer .send-button.queue");
  const stop = page.locator(".composer .send-button.stop");
  const hasText = value => page.waitForFunction(expected => document.querySelector(".composer textarea").value === expected, value);
  const attach = async name => {
    await page.locator('.composer-box input[type="file"]').setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("fixture") });
    await page.locator(".attachment-chip").getByText(name).waitFor();
  };
  const clearFiles = async () => {
    const remove = page.getByRole("button", { name: /^Убрать вложение:/ });
    while (await remove.count()) await remove.first().click();
  };
  const notify = (method, params) => emit({ type: "notification", message: { method, params } });
  const begin = (q, id) => {
    emit({ type: "turn", clientTaskId: q.clientTaskId, result: { threadId: "A", turn: { id } } });
    notify("turn/started", { threadId: "A", turn: { id } });
  };
  const end = (id, status = "completed") => notify("turn/completed", { threadId: "A", turn: { id, status } });
  const open = async id => {
    await row(id).click();
    const q = await take("readThread"); assert.equal(q.threadId, id);
    respond(q, turns("queue-" + id, 1));
    await page.getByText("Answer queue-" + id + "0", { exact: true }).waitFor();
  };
  const noSend = () => assert(!requests.some(r => r.type === "sendMessage"), "unexpected extra turn/start");
  await clearFiles();
  // Stop before the checkpoint resolves: no RPC turn or interrupt ever leaves.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route("**/api/project/checkpoint", route => { release(route); }, { times: 1 });
  await composer.fill("Cancel me"); await send.click();
  const checkpoint = await held; await stop.click(); await hasText("Cancel me");
  await checkpoint.fulfill({ json: { error: "fixture" } });
  await send.waitFor(); noSend();
  assert(!requests.some(r => r.type === "interrupt"));

  // Releasing the first turn reserves the next slot synchronously.
  await composer.fill("First"); await send.click(); const first = await take("sendMessage"); begin(first, "one");
  await composer.fill("Second"); await queue.click(); end("one");
  await composer.fill("Third"); await queue.click();
  const second = await take("sendMessage"); assert.equal(second.text, "Second"); noSend();
  begin(second, "two");
  notify("turn/completed", { threadId: "A", turn: { status: "completed" } });
  await page.getByRole("button", { name: "Прервать и отправить" }).click();
  const interrupt = await take("interrupt");
  assert.deepEqual([interrupt.threadId, interrupt.expectedTurnId], ["A", "two"]);
  emit({ type: "interrupt", result: {} }); noSend();
  end("two", "interrupted");
  const third = await take("sendMessage"); assert.equal(third.text, "Third"); noSend();
  begin(third, "three"); end("three"); await send.waitFor();

  // Switching views preserves the queue as an unsent draft in its own chat.
  await composer.fill("Background"); await send.click(); const active = await take("sendMessage"); begin(active, "background");
  await composer.fill("Queued draft"); await attach("queued.txt"); await queue.click();
  await composer.fill("Later draft"); await attach("later.txt");
  await open("B");
  assert.equal(await page.locator(".attachment-chip").count(), 0);
  await open("A"); await hasText("Queued draft\n\nLater draft");
  assert.deepEqual(await page.locator(".attachment-chip span").allTextContents(), ["queued.txt", "later.txt"]);
  end("background"); await send.waitFor(); noSend();
  await page.getByTitle("Центр задач").click();
  await page.locator(".task-center-item.completed").filter({ hasText: "Background" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".task-center-layer").waitFor({ state: "detached" });
  await page.locator(".project-row").filter({ hasText: "Beta" }).click(); await row("C").waitFor();
  assert.equal(await page.locator(".attachment-chip").count(), 0);
  await page.locator(".project-row").filter({ hasText: "Alpha" }).click();
  const restored = await take("readThread"); assert.equal(restored.threadId, "A"); respond(restored, turns("back", 1));
  await hasText("Queued draft\n\nLater draft"); assert.equal(await page.locator(".attachment-chip").count(), 2);
  await clearFiles();

  // A definitive pre-start error returns first, queued, then newer draft;
  // nothing is shown as waiting for a turn that can never complete.
  await composer.fill("Not sent"); await send.click(); const failing = await take("sendMessage");
  await composer.fill("Also unsent"); await attach("unsent.txt"); await queue.click();
  await composer.fill("Editing");
  emit({ type: "error", clientTaskId: failing.clientTaskId, operation: "sendMessage", notSent: true, message: "fixture" });
  await hasText("Not sent\n\nAlso unsent\n\nEditing");
  await page.locator(".attachment-chip").getByText("unsent.txt").waitFor(); await send.waitFor(); noSend();
  assert.equal(await page.getByRole("button", { name: "Прервать и отправить" }).count(), 0);
  console.log("queue recovery: cancellation, FIFO, chat/project drafts, rejected sends: ok");
}
