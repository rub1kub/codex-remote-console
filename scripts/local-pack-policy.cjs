const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function checkTarget(target, arch, hostArch) {
  if (target !== "darwin" || arch !== hostArch) {
    throw new Error(`На локальном Mac разрешена только сборка macOS/${hostArch}. Остальные платформы и архитектуры собираются на CI.`);
  }
}

function reserveSlot(file) {
  const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  // BSD lockf locks the inherited open file description. The parent keeps
  // its descriptor until exit, including SIGKILL. No daemon or polling.
  const lock = spawnSync("/usr/bin/lockf", ["-s", "-t", "0", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
  if (lock.status === 0) return fd;
  fs.closeSync(fd);
  if (lock.status === 75) throw new Error("На этом Mac уже идёт упаковка Codex Remote. Вторая сборка не запущена.");
  throw lock.error || new Error("Не удалось установить блокировку локальной сборки.");
}

let slot;
function reserveLocalMacBuild() {
  if (slot !== undefined) return;
  slot = reserveSlot(path.join(os.tmpdir(), `codex-remote-pack-${process.getuid()}.lock`));
  os.setPriority(0, Math.max(os.getPriority(0), 10));
}
module.exports = function beforePack(context) {
  if (process.platform !== "darwin" || (process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_ENVIRONMENT === "github-hosted")) return;
  checkTarget(context.electronPlatformName, require("electron-builder").Arch[context.arch], process.arch);
  reserveLocalMacBuild();
};
module.exports.checkTarget = checkTarget;
module.exports.reserveSlot = reserveSlot;
module.exports.reserveLocalMacBuild = reserveLocalMacBuild;
