import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";

// Real local search + bounded local read in a disposable profile. No CLI or SSH.
export async function testMatchPreview(page, base, dataDir) {
  page.setDefaultTimeout(5000);
  const projectPath = await mkdtemp(path.join(dataDir, "match-preview-"));
  const target = path.join(projectPath, "example.txt");
  const lines = Array.from({ length: 900 }, (_, i) => i + ":" + "x".repeat(172));
  lines[0] = ""; lines[1] = ""; lines[3] = "__CODEX_REMOTE_SECTION__ content";
  for (const n of [9, 220, 900]) lines[n - 1] = "  MATCH #" + n;
  const term = "Price.total(v2)";
  for (const [n, prefix] of [[10, 394], [11, 1100], [12, 12]]) {
    lines[n - 1] = "я".repeat(prefix) + term + "🙂".repeat(220) + term;
  }
  await writeFile(target, lines.join("\r\n") + "\r\n");
  const res = await page.request.post(base + "/api/profiles", { data: { mode: "local", name: "Совпадения QA", projectPath } });
  assert(res.ok()); const { profile } = await res.json();
  await page.route("**/api/profiles", r => r.fulfill({ json: { profiles: [profile] } }));
  await page.route("**/api/preferences", r => r.fulfill({ json: { preferences: { autoCheckUpdates: false, autoCheckAppUpdates: false } } }));
  await page.routeWebSocket("**/ws", socket => socket.onMessage(raw => {
    const q = JSON.parse(raw);
    if (q.type === "connect") socket.send(JSON.stringify({ type: "connection", status: "connected", profile }));
    if (q.type === "listThreads") socket.send(JSON.stringify({ type: "threads", viewId: q.viewId, result: { data: [] } }));
  }));
  let reads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/project/file") reads++; });
  await page.goto(base); await page.locator(".project-open").click();
  await page.getByRole("button", { name: "Команды", exact: true }).click();
  await page.getByPlaceholder("Что сделать?").fill("Файлы проекта");
  await page.locator(".command-item").filter({ has: page.getByText("Файлы проекта", { exact: true }) }).click();
  await page.getByRole("button", { name: "Содержимое", exact: true }).click();
  const search = page.getByPlaceholder("Поиск по содержимому (как grep)");
  await search.fill("MATCH #"); await search.press("Enter");
  const row = n => page.locator(".content-match-row").filter({ has: page.locator("small", { hasText: new RegExp("^" + n + "$") }) });
  const active = page.locator(".preview-line.active");
  for (const n of [9, 220]) {
    await row(n).click(); await page.locator(`.preview-line.active[data-line="${n}"]`).waitFor();
    assert.equal(await active.locator(".preview-line-text").textContent(), lines[n - 1]);
    assert.equal(await row(n).getAttribute("aria-current"), "location");
  }
  await row(900).click();
  const fallback = page.locator(".file-match-fallback");
  await fallback.getByText("Строка 900 за пределами предпросмотра.").waitFor();
  assert.equal(await fallback.locator("code").textContent(), lines[899]);
  assert.equal(await page.locator(".content-match-row.active, .preview-line.active").count(), 0);
  await fallback.getByText("Показать начало файла").click();
  assert((await fallback.locator("pre").textContent()).includes("__CODEX_REMOTE_SECTION__ content"));
  assert.equal(reads, 3);
  // A file can shrink between search and click. Do not select an unrelated
  // line just because the old line number is still in range.
  await writeFile(target, lines.slice(0, 8).join("\n") + "\nдругой текст\n");
  await row(9).click(); await fallback.getByText("Строка 9 изменилась после поиска.").waitFor();
  await row(220).click(); await fallback.getByText("Строки 220 больше нет в файле.").waitFor();
  await search.fill(""); assert.equal(await fallback.locator("code").textContent(), lines[219]);
  assert.equal(reads, 5);
  await writeFile(target, lines.join("\n") + "\n");
  await search.fill(term.toLowerCase()); await search.press("Enter");
  for (const n of [10, 11, 12]) {
    await row(n).locator("mark").first().waitFor();
    assert.equal(await row(n).count(), 1);
    assert.equal(await row(n).locator("mark").first().textContent(), term);
    const withinRow = await row(n).evaluate(el => {
      const box = el.querySelector("span").getBoundingClientRect();
      const hit = el.querySelector("mark").getBoundingClientRect();
      return hit.left >= box.left && hit.right <= box.right;
    });
    assert(withinRow, "Matched word is clipped in the results list");
    await row(n).click(); await page.locator(`.preview-line.active[data-line="${n}"]`).waitFor();
    assert.equal(await active.locator(".preview-line-text").textContent(), lines[n - 1]);
  }
  lines[9] = "другая строка";
  await writeFile(target, lines.join("\n") + "\n");
  await row(10).click(); await fallback.getByText("Строка 10 изменилась после поиска.").waitFor();
}
