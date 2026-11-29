const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkTarget, reserveSlot } = require("./local-pack-policy.cjs");

assert.doesNotThrow(() => checkTarget("darwin", "arm64", "arm64"));
for (const [platform, arch] of [["darwin", "x64"], ["win32", "arm64"], ["linux", "x64"]]) {
  assert.throws(() => checkTarget(platform, arch, "arm64"), /только сборка macOS/);
}
if (process.platform === "darwin") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-pack-policy-"));
  const lock = path.join(dir, "test.lock");
  try {
    const first = reserveSlot(lock);
    try { assert.throws(() => reserveSlot(lock), /уже идёт упаковка/); }
    finally { fs.closeSync(first); }
    fs.closeSync(reserveSlot(lock));
  } finally { fs.unlinkSync(lock); fs.rmdirSync(dir); }
}
console.log("local packaging guard: ok (no build started)");
