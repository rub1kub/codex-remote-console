// Build only the native .app when its actual inputs changed. The normal
// release workflow still produces installers on separate hosted machines.
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { reserveLocalMacBuild } = require("./local-pack-policy.cjs");

const root = path.resolve(__dirname, "..");
const inputs = ["src", "server", "electron", "public", "index.html", "package.json", "package-lock.json",
  "tsconfig.json", "tsconfig.server.json", "vite.config.ts", "build/icon.png", "build/icon.icns",
  "scripts/local-mac.cjs", "scripts/local-pack-policy.cjs", "scripts/mark-server-commonjs.cjs"];
const staged = path.join(root, "release", process.arch === "arm64" ? "mac-arm64" : "mac", "Codex Remote.app");
const installed = "/Applications/Codex Remote.app";

function fingerprint() {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...inputs], { cwd: root, encoding: "utf8" });
  const hash = createHash("sha256").update("mac-app:" + process.arch + "\0");
  for (const name of [...new Set(files.split("\0").filter(Boolean))].sort()) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    const bytes = fs.readFileSync(file);
    hash.update(name + "\0" + bytes.length + "\0").update(bytes);
  }
  return hash.digest("hex");
}

function matches(app, key) {
  const plist = path.join(app, "Contents/Info.plist");
  if (!fs.existsSync(plist) || !fs.existsSync(path.join(app, "Contents/Resources/app.asar")) ||
      !fs.existsSync(path.join(app, "Contents/MacOS/Codex Remote"))) return false;
  const r = spawnSync("/usr/bin/plutil", ["-extract", "CodexRemoteBuildID", "raw", "-o", "-", plist], { encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() === key;
}

async function main() {
  if (process.platform !== "darwin") throw new Error("Эта команда предназначена для macOS.");
  const checkOnly = process.argv.includes("--check");
  if (!checkOnly) reserveLocalMacBuild();
  const key = fingerprint();
  const current = [installed, staged].find(bundle => matches(bundle, key));
  if (current) { console.log("Актуальная сборка уже есть:", current); return; }
  if (checkOnly) { console.log("Исходники изменились или актуальной сборки нет."); process.exitCode = 1; return; }
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  process.env.RAYON_NUM_THREADS = "1";
  process.env.UV_THREADPOOL_SIZE = "2";
  execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  const { build, Platform, Arch } = require("electron-builder");
  await build({ projectDir: root, targets: Platform.MAC.createTarget("dir", Arch[process.arch]), publish: "never",
    config: { mac: { extendInfo: { CodexRemoteBuildID: key } } } });
  if (!matches(staged, key)) throw new Error("Не удалось проверить результат упаковки.");
  console.log("Готова одна нативная сборка:", staged);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
