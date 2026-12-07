import assert from "node:assert/strict";

export async function testProjectChatRestore(page, base) {
  page.setDefaultTimeout(5000);
  const profiles = ["A", "B", "C"].map(id => ({ id, name: "Проект " + id, projectPath: "/fixture/" + id, mode: "local" }));
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.route("**/api/thread-metadata", r => r.fulfill({ json: { threadMetadataByProfile: {}, threadOrders: {} } }));
  const reads = [], sends = [];
  await page.routeWebSocket("**/ws", socket => {
    let profile;
    socket.onMessage(raw => {
      const q = JSON.parse(raw), emit = payload => socket.send(JSON.stringify(payload));
      if (q.type === "connect") {
        profile = profiles.find(p => p.id === q.profileId);
        emit({ type: "connection", status: "connected", profile });
      }
      if (!profile) return;
      const thread = id => ({ id, name: profile.id + " №" + id, cwd: profile.projectPath, updatedAt: 1, createdAt: 1, source: "cli", turns: [] });
      if (q.type === "listThreads") emit({ type: "threads", viewId: q.viewId, result: { data: ["1", "2"].map(thread) } });
      if (q.type === "readThread") {
        reads.push(profile.id + q.threadId);
        emit({ type: "thread", viewId: q.viewId, result: { thread: thread(q.threadId) } });
      }
      if (q.type === "sendMessage") sends.push(q);
    });
  });
  const row = (p, id) => page.locator(".thread-main").getByText(p + " №" + id, { exact: true });
  const connect = async p => {
    await page.getByRole("button", { name: "Проект " + p + ". Не подключено", exact: true }).click();
    await row(p, "1").waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const editor = page.locator(".composer textarea");
  await page.goto(base); await connect("B"); await row("B", "1").click(); await editor.fill("черновик Б1");
  await connect("A"); await row("A", "2").click(); await editor.fill("черновик А2");
  reads.length = 0;
  await connect("B");
  assert.deepEqual(reads, ["B1"], "switch restored the last thread ID from another project");
  await page.getByRole("heading", { name: "B №1", exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "черновик Б1");
  reads.length = 0; await connect("C"); assert.deepEqual(reads, [], "unvisited project read a matching ID");
  await page.reload(); await connect("A");
  assert.deepEqual(reads, ["A2"]); assert.equal(await editor.inputValue(), "черновик А2");
  await connect("B"); assert.deepEqual(reads, ["A2", "B1"]);
  const legacyState = id => page.evaluate(threadId => {
    // Both projects contain this ID. The old selected profile is *not*
    // evidence of ownership; the active workspace tab still belongs to B1.
    localStorage.setItem("codex-remote-ui-state", JSON.stringify({ selectedProfileId: "A", activeThreadId: threadId }));
  }, id);
  reads.length = 0; await legacyState("1"); await page.reload();
  await connect("A"); assert.deepEqual(reads, [], "migration trusted the unpaired selected profile");
  await connect("B"); assert.deepEqual(reads, ["B1"], "migration lost the tab's known owner");
  reads.length = 0; await legacyState("2"); await page.reload();
  await connect("A"); await connect("B"); assert.deepEqual(reads, [], "an ownerless legacy selection triggered a read");
  assert.deepEqual(sends, []);
}
