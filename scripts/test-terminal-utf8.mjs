import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const { openTerminalSession, writeTerminalSession, closeTerminalSession, runProfileCommand } =
  createRequire(import.meta.url)("../build/server/remoteExec.js");
const dir = await mkdtemp(join(tmpdir(), "console-utf8-"));
const profile = { id: "utf8-test", name: "UTF-8", mode: "local", projectPath: dir };
const id = "utf8-test", events = new EventEmitter(), received = [];
const signal = AbortSignal.timeout(5000);
const ready = async check => { while (!check()) await once(events, "data", { signal }); };
try {
  openTerminalSession(id, profile, {}, {
    onData(data) { received.push(data); events.emit("data"); },
    onExit(code) { events.emit("exit", code); },
    onError(message) { events.emit("error", new Error(message)); }
  });
  const actual = [];
  for (const redirect of ["", " >&2"]) {
    received.length = 0;
    // Wait for the prefix of each OS read: the next write necessarily arrives
    // later, even on a fast machine or when the test runner is under load.
    writeTerminalSession(id, "printf 'prefix:\\320'" + redirect + "\n");
    await ready(() => received.join("").includes("prefix:"));
    const count = received.length;
    writeTerminalSession(id, "printf '\\257\\360\\237'" + redirect + "\n");
    await ready(() => received.length > count);
    writeTerminalSession(id, "printf '\\231\\202:end\\n'" + redirect + "\n");
    await ready(() => received.join("").includes(":end\n"));
    actual.push(received.join(""));
  }
  const closed = once(events, "exit", { signal }); writeTerminalSession(id, "exit\n"); await closed;
  const result = await runProfileCommand(profile, {},
    "printf '\\320'; printf '\\360\\237' >&2; sleep 0.1; printf '\\257'; printf '\\231\\202' >&2");
  assert.deepEqual({ terminal: actual, stdout: result.stdout, stderr: result.stderr },
    { terminal: ["prefix:Я🙂:end\n", "prefix:Я🙂:end\n"], stdout: "Я", stderr: "🙂" });
  console.log("terminal and command output: split UTF-8: ok");
} finally {
  closeTerminalSession(id);
  await rmdir(dir);
}
