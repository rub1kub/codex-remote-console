import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

// Exercise the real loopback route; the GitHub request never leaves the process.
const dir = await mkdtemp(path.join(os.tmpdir(), "app-update-qa-"));
process.env.CODEX_REMOTE_CONSOLE_HOME = dir;
process.env.CODEX_REMOTE_NO_AUTOSTART = "1";
const { startServer } = createRequire(import.meta.url)("../build/server/index.js");
const local = globalThis.fetch, upstream = [];
let server, fail = false, missing = false, previewTag = "1.0.5-rc.2";
try {
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ version: "1.0.4" }));
  globalThis.fetch = async url => {
    const u = new URL(url); assert.equal(u.host, "api.github.com");
    const stable = u.pathname.endsWith("/latest"); upstream.push(stable ? "stable" : "preview");
    if (fail) return new Response(null, { status: 503 });
    const release = version => ({ tag_name: "v" + version, html_url: "https://example.invalid/" + version });
    return Response.json(stable ? release("1.0.4") : missing ? [] : [{ ...release("9.0.0"), draft: true }, release(previewTag)]);
  };
  server = await startServer({ port: 0, root: dir, isProduction: true });
  const check = async suffix => (await (await local(server.url + "/api/app-update" + suffix)).json()).update;
  assert.equal((await check("")).updateAvailable, false);
  const prefs = await local(server.url + "/api/preferences", { method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appUpdateChannel: "preview" }) });
  assert(prefs.ok);
  const preview = await check(""); assert.equal(preview.latest, "1.0.5-rc.2");
  assert.equal(preview.updateAvailable, true, "a prerelease of a higher patch version is newer");
  assert.equal((await check("?channel=stable")).latest, "1.0.4");
  assert.equal((await check("?channel=preview")).latest, "1.0.5-rc.2");
  const invalid = await local(server.url + "/api/app-update?channel=invalid");
  assert.equal(invalid.status, 400); assert.deepEqual(upstream, ["stable", "preview", "stable", "preview"]);
  for (const [current, latest, newer] of [
    ["1.0.4", "1.0.4-rc.3", false], ["1.0.4-rc.4", "1.0.4-rc.12", true],
    ["1.0.4-alpha", "1.0.4", true], ["1.0.4+local", "1.0.4+ci", false]
  ]) {
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ version: current }));
    previewTag = latest; assert.equal((await check("?channel=preview")).updateAvailable, newer);
  }
  fail = true; assert.match((await check("?channel=stable")).error, /503/);
  fail = false; missing = true; assert((await check("?channel=preview")).error);
  console.log("app update API: isolated channels, prerelease, empty and refused upstream: ok");
} finally {
  globalThis.fetch = local; await server?.close(); await rm(dir, { recursive: true, force: true });
}
