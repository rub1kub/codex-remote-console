import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { access, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import { Client } from "ssh2";
import { shellQuote, shellQuotePath } from "./shellQuote";

import type {
  AppPreferences,
  CodexProfile,
  ConnectionSecrets,
  ContentSearchMatch,
  DirectoryListInput,
  DirectoryEntry,
  DirectoryListing,
  FileSearchResult,
  McpStatus,
  ProjectDiagnostic,
  ProjectDiff,
  ProjectFileEntry,
  ProjectFileContent,
  ProjectFileListing,
  ProjectHealth
} from "./types";

export type CommandResult = {
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

export type CodexCliStatus = {
  installed: string;
  latest: string;
  path: string;
  missing: boolean;
  broken: boolean;
  updateAvailable: boolean;
  command: string;
  installCommand: string;
  message?: string;
  stdout: string;
  stderr: string;
};

const COMMAND_TIMEOUT_MS = 180_000;

function expandLocalPath(value: string) {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

function parseSshTarget(target: string, port?: number) {
  const atIndex = target.lastIndexOf("@");
  const username =
    atIndex > 0 ? target.slice(0, atIndex) : os.userInfo().username;
  let host = atIndex > 0 ? target.slice(atIndex + 1) : target;
  let parsedPort = port;

  const colonIndex = host.lastIndexOf(":");
  if (!parsedPort && colonIndex > 0 && !host.includes("]")) {
    const maybePort = Number(host.slice(colonIndex + 1));
    if (Number.isInteger(maybePort) && maybePort > 0 && maybePort <= 65535) {
      parsedPort = maybePort;
      host = host.slice(0, colonIndex);
    }
  }

  return { host, username, port: parsedPort ?? 22 };
}

function compareVersions(left: string, right: string) {
  const leftParts = left.split(".").map((part) => Number(part) || 0);
  const rightParts = right.split(".").map((part) => Number(part) || 0);
  const length = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < length; index += 1) {
    const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (diff !== 0) return diff;
  }

  return 0;
}

function parseKeyValue(stdout: string) {
  return stdout.split(/\r?\n/).reduce<Record<string, string>>((acc, line) => {
    const index = line.indexOf("=");
    if (index > 0) {
      acc[line.slice(0, index)] = line.slice(index + 1);
    }
    return acc;
  }, {});
}

function cleanText(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function cleanProjectRelativePath(value: unknown, fallback = ".") {
  const clean = cleanText(value, fallback).replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (!clean || clean === ".") return ".";
  if (clean.startsWith("/") || clean.split("/").includes("..") || clean.includes("\0")) {
    throw new Error("Path must stay inside the project.");
  }
  return clean;
}

function getCodexInstallCommand(
  profile: CodexProfile,
  preferences: AppPreferences
) {
  return profile.updateCommand || preferences.defaultUpdateCommand;
}

const codexCommandHint = "Проверьте поле «Команда Codex» в параметрах проекта.";

function hasCustomCodexCommand(profile: CodexProfile) {
  return (profile.codexBin || "codex") !== "codex";
}

function codexMissingMessage(profile: CodexProfile) {
  const target =
    profile.mode === "local"
      ? "на этом компьютере"
      : `на сервере ${profile.sshTarget}`;
  if (hasCustomCodexCommand(profile)) {
    return `Codex CLI не найден ${target} по команде из профиля. ${codexCommandHint}`;
  }
  return `Codex CLI не найден ${target}. Откройте Настройки -> Codex, нажмите "Установить" и подключитесь к проекту снова.`;
}

function codexBrokenMessage(profile: CodexProfile, diagnostic = "") {
  const target =
    profile.mode === "local"
      ? "на этом компьютере"
      : `на сервере ${profile.sshTarget}`;
  const reason = /Missing optional dependency @openai\/codex-/i.test(diagnostic)
    ? "Отсутствует платформенный пакет Codex."
    : "Команда codex --version завершается с ошибкой.";
  return `Установка Codex CLI повреждена ${target}. ${reason} Нажмите "Восстановить Codex" и подключитесь снова.`;
}

function buildCodexStatusCommand(profile: CodexProfile, includeLatest: boolean) {
  const codexBin = shellQuotePath(profile.codexBin || "codex");
  return [
    "set +e",
    `CODEX_PATH="$(command -v ${codexBin} 2>/dev/null)"`,
    `VERSION_RAW="$(${codexBin} --version 2>&1)"`,
    "VERSION_EXIT=$?",
    'INSTALLED=""',
    'if [ "$VERSION_EXIT" -eq 0 ]; then INSTALLED="$(printf "%s" "$VERSION_RAW" | awk \'{print $NF}\')"; fi',
    includeLatest ? 'LATEST="$(npm view @openai/codex version 2>/dev/null)"' : 'LATEST=""',
    'DIAGNOSTIC="$(printf "%s" "$VERSION_RAW" | tr \'\\r\\n\' \'  \' | cut -c1-1200)"',
    'printf "installed=%s\\n" "$INSTALLED"',
    'printf "latest=%s\\n" "$LATEST"',
    'printf "path=%s\\n" "$CODEX_PATH"',
    'printf "version_exit=%s\\n" "$VERSION_EXIT"',
    'printf "diagnostic=%s\\n" "$DIAGNOSTIC"'
  ].join("; ");
}

function parseCodexCliStatus(
  profile: CodexProfile,
  preferences: AppPreferences,
  result: CommandResult
): CodexCliStatus {
  const parsed = parseKeyValue(result.stdout);
  const installed = parsed.installed ?? "";
  const latest = parsed.latest ?? "";
  const cliPath = parsed.path ?? "";
  const versionExit = Number(parsed.version_exit ?? "1");
  const diagnostic = parsed.diagnostic ?? "";
  const missing = !cliPath;
  const broken = Boolean(cliPath) && versionExit !== 0;
  const installCommand = getCodexInstallCommand(profile, preferences);

  return {
    installed,
    latest,
    path: cliPath,
    missing,
    broken,
    updateAvailable:
      !broken && Boolean(installed && latest) && compareVersions(installed, latest) < 0,
    command: installCommand,
    installCommand,
    message: missing
      ? codexMissingMessage(profile)
      : broken
        ? codexBrokenMessage(profile, diagnostic)
        : undefined,
    stdout: result.stdout,
    stderr: result.stderr
  };
}

function validateTarget(target: string) {
  if (/[\r\n\t ]/.test(target)) {
    throw new Error("Укажите один SSH сервер, например user@host.");
  }
}

function normalizeBrowsePath(value: unknown, mode: CodexProfile["mode"]) {
  const cleaned = cleanText(value);
  if (cleaned) return cleaned;
  return mode === "local" ? os.homedir() : "~";
}

function parentOf(currentPath: string, mode: CodexProfile["mode"]) {
  const parent = mode === "local"
    ? path.dirname(currentPath)
    : path.posix.dirname(currentPath);
  return parent && parent !== currentPath ? parent : undefined;
}

function joinRemotePath(parent: string, name: string) {
  if (parent === "/") return `/${name}`;
  return `${parent.replace(/\/+$/, "")}/${name}`;
}

async function pathExists(value: string) {
  try {
    await access(value);
    return true;
  } catch {
    return false;
  }
}

function buildDirectoryProbeProfile(input: DirectoryListInput): CodexProfile {
  const mode = input.mode === "local" ? "local" : "ssh";
  const sshTarget = cleanText(input.sshTarget);
  if (mode === "ssh") {
    if (!sshTarget) throw new Error("Укажите сервер.");
    validateTarget(sshTarget);
  }

  return {
    id: "directory-browser",
    name: "directory-browser",
    mode,
    sshTarget,
    port: input.port,
    identityFile: cleanText(input.identityFile),
    projectPath: normalizeBrowsePath(input.path ?? input.projectPath, mode),
    codexBin: "codex",
    approvalPolicy: "never",
    sandboxMode: "read-only",
    createdAt: "",
    updatedAt: ""
  };
}

async function listLocalDirectories(
  profile: CodexProfile
): Promise<DirectoryListing> {
  const currentPath = expandLocalPath(profile.projectPath);
  const entries = await readdir(currentPath, { withFileTypes: true });
  const directories = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async (entry): Promise<DirectoryEntry> => {
        const entryPath = path.join(currentPath, entry.name);
        return {
          name: entry.name,
          path: entryPath,
          isGit: await pathExists(path.join(entryPath, ".git")),
          hasPackageJson: await pathExists(path.join(entryPath, "package.json"))
        };
      })
  );
  return {
    currentPath,
    parentPath: parentOf(currentPath, "local"),
    entries: directories.sort((left, right) => left.name.localeCompare(right.name))
  };
}

const directoryListCommand = [
  'CURRENT="$(pwd -P)"',
  'printf "cwd=%s\\n" "$CURRENT"',
  'for entry in "$CURRENT"/* "$CURRENT"/.[!.]* "$CURRENT"/..?*; do [ -d "$entry" ] || continue; name="${entry##*/}"; if [ "$name" = "." ] || [ "$name" = ".." ]; then continue; fi; git=0; pkg=0; [ -d "$entry/.git" ] && git=1; [ -f "$entry/package.json" ] && pkg=1; printf "dir=%s\\t%s\\t%s\\n" "$name" "$git" "$pkg"; done | LC_ALL=C sort'
].join("; ");

function parseRemoteDirectoryListing(stdout: string): DirectoryListing {
  let currentPath = "";
  const entries: DirectoryEntry[] = [];

  stdout.split(/\r?\n/).forEach((line) => {
    if (line.startsWith("cwd=")) {
      currentPath = line.slice(4);
    } else if (line.startsWith("dir=")) {
      const [name, git, pkg] = line.slice(4).split("\t");
      if (name) {
        entries.push({
          name,
          path: joinRemotePath(currentPath, name),
          isGit: git === "1",
          hasPackageJson: pkg === "1"
        });
      }
    }
  });

  if (!currentPath) {
    throw new Error("Сервер не вернул текущую папку.");
  }

  return {
    currentPath,
    parentPath: parentOf(currentPath, "ssh"),
    entries
  };
}

// Local project tooling is built on POSIX shell scripts, so on Windows the
// commands must run through a bash port (Git Bash). WSL's System32 bash.exe is
// excluded: it executes inside the WSL distro, not the Windows environment
// where the project and Codex CLI live.
let cachedWindowsBash: string | null | undefined;

export function findWindowsBash(): string | null {
  if (cachedWindowsBash !== undefined) return cachedWindowsBash;

  const candidates = [
    process.env.CODEX_REMOTE_BASH,
    process.env.ProgramFiles &&
      path.join(process.env.ProgramFiles, "Git", "bin", "bash.exe"),
    process.env["ProgramFiles(x86)"] &&
      path.join(process.env["ProgramFiles(x86)"], "Git", "bin", "bash.exe"),
    process.env.LOCALAPPDATA &&
      path.join(process.env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe")
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      cachedWindowsBash = candidate;
      return candidate;
    }
  }

  const located = spawnSync("where.exe", ["bash.exe"], {
    encoding: "utf8",
    windowsHide: true
  });
  const found =
    located.status === 0
      ? located.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line && !/\\system32\\/i.test(line))
      : "";

  cachedWindowsBash = found || null;
  return cachedWindowsBash;
}

const windowsBashMissingMessage =
  "Для локальных проектов на Windows нужен Git Bash. Установите Git для Windows (git-scm.com) и перезапустите приложение.";

function runLocalCommand(profile: CodexProfile, command: string, signal?: AbortSignal) {
  if (process.platform === "win32") {
    const bash = findWindowsBash();
    if (!bash) {
      return Promise.reject(new Error(windowsBashMissingMessage));
    }
    const child = spawn(bash, ["-lc", command], {
      cwd: expandLocalPath(profile.projectPath),
      windowsHide: true,
      signal
    });
    return collectChild(child, command);
  }

  const child = spawn("bash", ["-lc", command], {
    cwd: expandLocalPath(profile.projectPath),
    detached: Boolean(signal)
  });

  return collectChild(child, command, COMMAND_TIMEOUT_MS, signal);
}

// Each pipe keeps its own incomplete UTF-8 character between data events.
function readUtf8(stream: Readable | null, onText: (text: string) => void) {
  stream?.setEncoding("utf8").on("data", onText);
}

function collectChild(
  child: ReturnType<typeof spawn>,
  command: string,
  timeoutMs = COMMAND_TIMEOUT_MS,
  groupSignal?: AbortSignal
) {
  return new Promise<CommandResult>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const kill = () => {
      // Only a cancellable local preflight starts its own process group.
      if (groupSignal && child.pid && child.exitCode === null && child.signalCode === null) {
        try { process.kill(-child.pid, "SIGTERM"); return; } catch { /* Already gone; fall back to the child handle. */ }
      }
      child.kill("SIGTERM");
    };
    const timer = setTimeout(() => {
      cleanup();
      kill();
      reject(new Error(`Command timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      groupSignal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      kill();
      reject(groupSignal?.reason ?? new Error("Connection cancelled."));
    };

    readUtf8(child.stdout, (text) => {
      stdout += text;
    });
    readUtf8(child.stderr, (text) => {
      stderr += text;
    });
    child.on("error", (error) => {
      cleanup();
      reject(error);
    });
    child.on("close", (exitCode) => {
      cleanup();
      resolve({ command, stdout, stderr, exitCode });
    });
    if (groupSignal?.aborted) abort();
    else groupSignal?.addEventListener("abort", abort, { once: true });
  });
}

function runSystemSshCommand(profile: CodexProfile, command: string, signal?: AbortSignal) {
  const args = [
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "ServerAliveInterval=30",
    "-o",
    "ServerAliveCountMax=3"
  ];

  if (profile.port) args.push("-p", String(profile.port));
  if (profile.identityFile) args.push("-i", expandLocalPath(profile.identityFile));

  const remoteCommand = [
    `cd ${shellQuotePath(profile.projectPath)}`,
    command
  ].join(" && ");
  args.push(profile.sshTarget, `bash -lc ${shellQuote(remoteCommand)}`);

  return collectChild(spawn("ssh", args, { cwd: process.cwd(), signal }), command);
}

function runSsh2Command(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  command: string,
  signal?: AbortSignal
) {
  const { host, username, port } = parseSshTarget(
    profile.sshTarget,
    profile.port
  );
  const remoteCommand = [
    `cd ${shellQuotePath(profile.projectPath)}`,
    command
  ].join(" && ");

  return new Promise<CommandResult>((resolve, reject) => {
    const client = new Client();
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      cleanup();
      client.end();
      reject(new Error(`Command timed out after ${COMMAND_TIMEOUT_MS}ms.`));
    }, COMMAND_TIMEOUT_MS);

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      client.end();
      reject(signal?.reason ?? new Error("Connection cancelled."));
    };
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, { once: true });

    client
      .on("ready", () => {
        if (signal?.aborted) return;
        client.exec(`bash -lc ${shellQuote(remoteCommand)}`, (error, stream) => {
          if (signal?.aborted) {
            stream?.close();
            return;
          }
          if (error) {
            cleanup();
            reject(error);
            return;
          }
          readUtf8(stream, (text) => {
            stdout += text;
          });
          readUtf8(stream.stderr, (text) => {
            stderr += text;
          });
          stream.on("close", (exitCode: number | null) => {
            cleanup();
            client.end();
            resolve({ command, stdout, stderr, exitCode });
          });
        });
      })
      .on("error", (error) => {
        cleanup();
        reject(error);
      })
      .connect({
        host,
        port,
        username,
        password: secrets.password,
        readyTimeout: 20_000,
        keepaliveInterval: 30_000,
        keepaliveCountMax: 3
      });
  });
}

export function runProfileCommand(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  command: string,
  signal?: AbortSignal
) {
  if (profile.mode === "local") {
    return runLocalCommand(profile, command, signal);
  }
  if (secrets.password) {
    return runSsh2Command(profile, secrets, command, signal);
  }
  return runSystemSshCommand(profile, command, signal);
}

function validateProjectCommand(command: string) {
  if (!command.trim()) {
    throw new Error("Команда пустая.");
  }
  if (command.length > 4000) {
    throw new Error("Команда слишком длинная.");
  }
  if (command.includes("\0")) {
    throw new Error("Команда содержит недопустимый символ.");
  }
  return command;
}

function parseSections(stdout: string) {
  const sections: Array<{ title: string; body: string }> = [];
  let current: { title: string; lines: string[] } | null = null;

  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("__CODEX_REMOTE_SECTION__ ")) {
      if (current) {
        sections.push({ title: current.title, body: current.lines.join("\n").trim() });
      }
      current = {
        title: line.replace("__CODEX_REMOTE_SECTION__ ", "").trim(),
        lines: []
      };
      continue;
    }

    if (current) {
      current.lines.push(line);
    }
  }

  if (current) {
    sections.push({ title: current.title, body: current.lines.join("\n").trim() });
  }

  return sections;
}

function sectionBody(sections: Array<{ title: string; body: string }>, title: string) {
  return sections.find((section) => section.title === title)?.body.trim() ?? "";
}

const projectConfinementPrelude = [
  "project_realpath(){",
  '  local resolved target_dir target_name;',
  '  if command -v realpath >/dev/null 2>&1; then command realpath "$1"; return; fi;',
  '  if command -v readlink >/dev/null 2>&1; then resolved="$(readlink -f "$1" 2>/dev/null)" && [ -n "$resolved" ] && { printf "%s\\n" "$resolved"; return; }; fi;',
  '  if [ -d "$1" ]; then (cd -P -- "$1" 2>/dev/null && pwd -P); return; fi;',
  '  target_dir="$(dirname "$1")"; target_name="$(basename "$1")";',
  '  (cd -P -- "$target_dir" 2>/dev/null && [ ! -L "$target_name" ] && printf "%s/%s\\n" "$(pwd -P)" "$target_name");',
  "}",
  'PROJECT_ROOT="$(project_realpath . 2>/dev/null)"',
  'if [ -z "$PROJECT_ROOT" ] || [ ! -d "$PROJECT_ROOT" ]; then printf "project root unavailable\\n" >&2; exit 90; fi',
  "project_path_is_inside(){",
  '  [ "$PROJECT_ROOT" = "/" ] && return 0;',
  '  case "$1" in "$PROJECT_ROOT"|"$PROJECT_ROOT"/*) return 0;; *) return 1;; esac;',
  "}",
  "project_resolve_inside(){",
  '  local resolved;',
  '  resolved="$(project_realpath "$1" 2>/dev/null)" || return 1;',
  '  project_path_is_inside "$resolved" || return 1;',
  '  printf "%s\\n" "$resolved";',
  "}",
  "project_safe_file(){",
  '  local resolved;',
  '  resolved="$(project_resolve_inside "$1")" || return 1;',
  '  [ -f "$resolved" ] || return 1;',
  '  printf "%s\\n" "$resolved";',
  "}",
  'cd -P -- "$PROJECT_ROOT" || exit 90'
];

function projectHealthCommand(profile: CodexProfile) {
  const codexBin = shellQuotePath(profile.codexBin || "codex");
  const missingCli = hasCustomCodexCommand(profile) ? codexCommandHint : "не установлен или не в PATH";
  return [
    "set +e",
    ...projectConfinementPrelude,
    'section(){ printf "\\n__CODEX_REMOTE_SECTION__ %s\\n" "$1"; }',
    'diag(){ printf "diag=%s\\t%s\\t%s\\t%s\\n" "$1" "$2" "$3" "$4"; }',
    "section cwd",
    'printf "%s\\n" "$PROJECT_ROOT"',
    "section diagnostics",
    profile.mode === "local"
      ? 'diag local ok "На этом компьютере" "команда выполнена в локальной папке проекта"'
      : 'diag ssh ok "SSH" "команда на проекте выполнена"',
    'if [ -d "$PROJECT_ROOT" ]; then diag project-dir ok "Папка проекта" "$PROJECT_ROOT"; else diag project-dir fail "Папка проекта" "не найдена"; fi',
    'if [ -r . ]; then diag read ok "Чтение" "папка доступна для чтения"; else diag read fail "Чтение" "нет прав на чтение"; fi',
    'if [ -w . ]; then tmp=".codex-remote-write-test-$$"; if (: > "$tmp") 2>/dev/null; then rm -f "$tmp"; diag write ok "Запись" "write-test прошел"; else diag write warn "Запись" "папка помечена writable, но write-test не прошел"; fi; else diag write warn "Запись" "нет прав на запись"; fi',
    'DISK_AVAILABLE_KB="$(df -Pk "$PROJECT_ROOT" 2>/dev/null | awk \'NR==2 {print $4}\')"; DISK_USED_PERCENT="$(df -Pk "$PROJECT_ROOT" 2>/dev/null | awk \'NR==2 {print $5}\')"; if [ -z "$DISK_AVAILABLE_KB" ]; then diag disk info "Диск" "не удалось определить свободное место"; elif [ "$DISK_AVAILABLE_KB" -lt 1048576 ]; then DISK_AVAILABLE_MB=$((DISK_AVAILABLE_KB / 1024)); diag disk warn "Диск" "свободно ${DISK_AVAILABLE_MB} МБ, занято ${DISK_USED_PERCENT}"; else DISK_AVAILABLE_GB=$((DISK_AVAILABLE_KB / 1048576)); diag disk ok "Диск" "свободно ${DISK_AVAILABLE_GB} ГБ, занято ${DISK_USED_PERCENT}"; fi',
    'ROOT_COUNT="$(find . -maxdepth 1 -mindepth 1 -not -path "./.git" 2>/dev/null | wc -l | tr -d " ")"; if [ "${ROOT_COUNT:-0}" -gt 0 ]; then diag file-tree ok "Файлы" "найдено ${ROOT_COUNT} элементов в корне"; else diag file-tree warn "Файлы" "корень проекта пуст или недоступен"; fi',
    `CODEX_PATH="$(command -v ${codexBin} 2>/dev/null)"`,
    `if [ -z "$CODEX_PATH" ]; then diag codex fail "Codex CLI" ${shellQuote(missingCli)}`,
    `elif CODEX_VERSION="$(${codexBin} --version 2>/dev/null)"; then`,
    '  CODEX_VERSION="$(printf "%s\\n" "$CODEX_VERSION" | head -n 1)"; diag codex ok "Codex CLI" "${CODEX_VERSION:-найден} ${CODEX_PATH}"',
    'else diag codex fail "Codex CLI" "команда --version завершилась с ошибкой (код $?)"; fi',
    `if ${codexBin} app-server --help >/dev/null 2>&1; then diag app-server ok "App server" "команда app-server доступна"; else diag app-server warn "App server" "команда app-server недоступна или CLI старый"; fi`,
    'if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then diag git ok "Git" "репозиторий найден"; else diag git warn "Git" "это не git-репозиторий"; fi',
    'PACKAGE_JSON="$(project_safe_file ./package.json 2>/dev/null)"',
    'if [ -n "$PACKAGE_JSON" ]; then diag package ok "package.json" "найден"; else diag package info "package.json" "не найден или ведет за пределы проекта"; fi',
    'section git',
    'if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git status --short -- .; else printf "not a git repository\\n"; fi',
    'section package',
    'if [ -n "$PACKAGE_JSON" ]; then node -e \'const fs=require("fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));console.log("name="+(p.name||""));console.log("scripts="+Object.keys(p.scripts||{}).join(","));\' "$PACKAGE_JSON" 2>/dev/null || printf "package.json found\\n"; else printf "package.json not found\\n"; fi',
    'section package-manager',
    'if project_safe_file ./pnpm-lock.yaml >/dev/null; then echo pnpm; elif project_safe_file ./yarn.lock >/dev/null; then echo yarn; elif project_safe_file ./bun.lockb >/dev/null || project_safe_file ./bun.lock >/dev/null; then echo bun; elif project_safe_file ./package-lock.json >/dev/null; then echo npm; else echo ""; fi',
    'section tools',
    'for tool in git node npm pnpm yarn bun python python3 rg; do command -v "$tool" >/dev/null 2>&1 && printf "%s " "$tool"; done; printf "\\n"',
    'section checks',
    'if [ -n "$PACKAGE_JSON" ]; then node -e \'const fs=require("fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const scripts=p.scripts||{};for(const key of Object.keys(scripts)){if(/^(test|lint|build|typecheck|check|ci)(:|$)/.test(key)) console.log(key)}\' "$PACKAGE_JSON" 2>/dev/null; fi',
    'section logs',
    'find . -maxdepth 3 -type f \\( -name "*.log" -o -name "npm-debug.log*" -o -name "yarn-error.log*" \\) -not -path "./node_modules/*" -not -path "./.git/*" 2>/dev/null | head -5'
  ].join("\n");
}

function parseProjectDiagnostics(body: string): ProjectDiagnostic[] {
  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("diag="))
    .map((line) => {
      const [id, status, label, detail] = line.slice(5).split("\t");
      const cleanStatus =
        status === "ok" || status === "warn" || status === "fail" || status === "info"
          ? status
          : "info";
      return {
        id: id || "check",
        status: cleanStatus,
        label: label || id || "Проверка",
        detail: detail || ""
      };
    });
}

export async function inspectProjectHealth(
  profile: CodexProfile,
  secrets: ConnectionSecrets
): Promise<ProjectHealth> {
  const command = projectHealthCommand(profile);
  const result = await runProfileCommand(profile, secrets, command);
  const sections = parseSections(result.stdout);
  const gitBody = sectionBody(sections, "git");
  const packageBody = sectionBody(sections, "package");
  const scriptsLine = packageBody
    .split(/\r?\n/)
    .find((line) => line.startsWith("scripts="));
  const scripts = scriptsLine
    ? scriptsLine.replace(/^scripts=/, "").split(",").map((item) => item.trim()).filter(Boolean)
    : [];
  const checksBody = sectionBody(sections, "checks");
  const dirtyFiles = gitBody && !/not a git repository/i.test(gitBody)
    ? gitBody.split(/\r?\n/).filter(Boolean).length
    : 0;

  return {
    cwd: sectionBody(sections, "cwd") || profile.projectPath,
    isGit: Boolean(gitBody) && !/not a git repository/i.test(gitBody),
    dirtyFiles,
    packageJson: Boolean(packageBody) && !/package\.json not found/i.test(packageBody),
    packageManager: sectionBody(sections, "package-manager") || "не найден",
    scripts,
    availableChecks: checksBody.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
    diagnostics: parseProjectDiagnostics(sectionBody(sections, "diagnostics")),
    sections,
    command,
    exitCode: result.exitCode
  };
}

const FILE_PREVIEW_BYTES = 120000;

export async function readProjectDiff(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  files: string[] = []
): Promise<ProjectDiff> {
  const cleanFiles = files
    .map((file) => cleanText(file))
    .filter(Boolean)
    .map((file) => cleanProjectRelativePath(file))
    .slice(0, 30);
  const fileArgs = cleanFiles.length > 0
    ? ` -- ${cleanFiles.map(shellQuote).join(" ")}`
    : " -- .";
  const validateFileArgs = cleanFiles.length > 0
    ? [
        `for TARGET in ${cleanFiles.map(shellQuote).join(" ")}; do`,
        '  if [ -e "./$TARGET" ] || [ -L "./$TARGET" ]; then project_resolve_inside "./$TARGET" >/dev/null || { printf "outside project\\n" >&2; exit 2; }; fi;',
        "done"
      ]
    : [];
  const singleFile = cleanFiles.length === 1;
  const statusCommand = `git --literal-pathspecs status --short${fileArgs}`;
  const command = [
    "set +e",
    ...projectConfinementPrelude,
    ...validateFileArgs,
    'if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then printf "__CODEX_REMOTE_SECTION__ status\\nnot a git repository\\n__CODEX_REMOTE_SECTION__ diff\\n"; exit 0; fi',
    'printf "__CODEX_REMOTE_SECTION__ status\\n"',
    ...(singleFile ? [
      `STATUS="$(${statusCommand})" || exit $?`,
      'if [ -n "$STATUS" ]; then printf "%s\\n" "$STATUS"; fi'
    ] : [statusCommand]),
    'printf "__CODEX_REMOTE_SECTION__ diff\\n"',
    ...(singleFile ? [
      'case "$STATUS" in "?? "*)',
      `  TARGET=${shellQuote(cleanFiles[0])}`,
      // Only a named, bounded regular file; never traverse an untracked directory
      // or follow a symlink. The project-wide patch retains normal Git semantics.
      `  if [ -n "$(find "./$TARGET" -prune -type f -size -${FILE_PREVIEW_BYTES + 1}c -print)" ] && [ "$(LC_ALL=C awk 'END {print NR}' < "./$TARGET")" -le 2000 ]; then`,
      '    ROOT="$(git rev-parse --show-toplevel)" && PREFIX="$(git rev-parse --show-prefix)" || exit 2',
      '    git -C "$ROOT" diff --no-index --no-ext-diff --no-textconv --minimal -- /dev/null "$PREFIX$TARGET"',
      '    RC=$?; [ "$RC" -le 1 ] || exit "$RC"',
      '  fi',
      '  exit 0 ;; esac'
    ] : []),
    `git --literal-pathspecs diff --no-ext-diff --minimal${fileArgs}`,
    'printf "__CODEX_REMOTE_SECTION__ index-diff\\n"',
    `git --literal-pathspecs diff --cached --no-ext-diff --minimal${fileArgs}`
  ].join("\n");
  const result = await runProfileCommand(profile, secrets, command);
  // Unlike diagnostic sections these are Git payloads: leading spaces in
  // status columns and trailing hunk whitespace/newlines are significant.
  const header = /^__CODEX_REMOTE_SECTION__ status\r?\n/m.exec(result.stdout);
  const body = header ? result.stdout.slice(header.index + header[0].length) : "";
  const divider = /^__CODEX_REMOTE_SECTION__ diff\r?\n/m.exec(body);
  const patch = divider ? body.slice(divider.index + divider[0].length) : "";
  const indexDivider = /^__CODEX_REMOTE_SECTION__ index-diff\r?\n/m.exec(patch);
  return {
    status: divider ? body.slice(0, divider.index) : "",
    diff: indexDivider ? patch.slice(0, indexDivider.index) + patch.slice(indexDivider.index + indexDivider[0].length) : patch,
    indexDiffStart: indexDivider?.index,
    command,
    exitCode: result.exitCode
  };
}

export async function searchProjectFiles(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  query: string
): Promise<FileSearchResult[]> {
  const cleanQuery = cleanText(query).toLowerCase();
  if (!cleanQuery) return [];

  const command = [
    "set +e",
    ...projectConfinementPrelude,
    "if command -v rg >/dev/null 2>&1; then",
    "rg --files --hidden -g '!.git' -g '!node_modules' -g '!dist' -g '!build' 2>/dev/null;",
    "else",
    "find . -path './.git' -prune -o -path './node_modules' -prune -o -path './dist' -prune -o -path './build' -prune -o -type f -print 2>/dev/null | sed 's#^./##';",
    "fi | while IFS= read -r file; do",
    '  file="${file#./}"; [ -n "$file" ] || continue;',
    '  resolved="$(project_safe_file "./$file" 2>/dev/null)" || continue;',
    '  printf "%s\\n" "$file";',
    "done"
  ].join("\n");
  const result = await runProfileCommand(profile, secrets, command);
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((file) => !/(^|\/)(__pycache__|node_modules|dist|build|venv|\.venv)(\/|$)/.test(file))
    .filter((file) => !file.endsWith(".pyc"))
    .filter((file) => file.toLowerCase().includes(cleanQuery))
    .slice(0, 30)
    .map((file) => ({ path: file, label: path.posix.basename(file) }));
}

const searchContextBefore = 8, searchContextAfter = 80, contentSearchLimit = 200;

function parseContentSearchOutput(stdout: string, literal: RegExp): ContentSearchMatch[] {
  const results: ContentSearchMatch[] = [];
  // Both engines emit path<NUL>line:text<LF>. Neither colons nor newlines
  // in the path identify the beginning of a match.
  for (let start = 0; start < stdout.length && results.length < contentSearchLimit;) {
    const pathEnd = stdout.indexOf("\0", start);
    if (pathEnd < 0) break;
    const matchEnd = stdout.indexOf("\n", pathEnd + 1);
    if (matchEnd < 0) break;
    const file = stdout.slice(start, pathEnd).replace(/^\.\//, "");
    const match = /^(\d+):([^\n]*?)\r?$/.exec(stdout.slice(pathEnd + 1, matchEnd));
    start = matchEnd + 1;
    if (!file || !match) continue;
    const line = Number(match[1]);
    if (!Number.isSafeInteger(line) || line < 1) continue;
    const text = match[2], hit = literal.exec(text);
    // When neither context limit was reached the search engine returned the
    // entire line: the preview can still check it for an exact match.
    const excerpt = !hit || [...text.slice(0, hit.index)].length >= searchContextBefore ||
      [...text.slice(hit.index + hit[0].length)].length >= searchContextAfter;
    results.push({ path: file, line, text, ...(excerpt ? { excerpt: true } : {}) });
  }
  return results;
}

export async function searchProjectFileContents(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  query: string
): Promise<ContentSearchMatch[]> {
  const cleanQuery = cleanText(query);
  if (!cleanQuery) return [];

  // Only the context is a pattern; punctuation in the user's term is literal.
  const escaped = cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const literal = new RegExp(escaped, "iu");
  const pattern = shellQuote(`.{0,${searchContextBefore}}${escaped}.{0,${searchContextAfter}}`);
  const command = [
    "set +e",
    ...projectConfinementPrelude,
    "if command -v rg >/dev/null 2>&1; then",
    `rg --no-config -Hnoi --null --no-heading --hidden -g '!.git' -g '!node_modules' -g '!dist' -g '!build' -- ${pattern} . 2>/dev/null;`,
    "else",
    `grep -rnIHoiE --null --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build -- ${pattern} . 2>/dev/null;`,
    // Both tools emit one fragment per non-overlapping hit. Keep one per line
    // and cap output on the project host, before it crosses the SSH transport.
    "fi | (",
    "  count=0; last_file=; last_line=;",
    "  while IFS= read -r -d '' file && IFS= read -r match; do",
    '    line=${match%%:*};',
    '    if [[ "$file" == "$last_file" && "$line" == "$last_line" ]]; then continue; fi;',
    '    printf "%s\\0%s\\n" "$file" "$match";',
    '    last_file=$file; last_line=$line; count=$((count + 1));',
    `    if [ "$count" -ge ${contentSearchLimit} ]; then break; fi;`,
    "  done",
    ")"
  ].join("\n");

  const result = await runProfileCommand(profile, secrets, command);
  return parseContentSearchOutput(result.stdout, literal);
}

function parentProjectPath(value: string) {
  if (!value || value === ".") return undefined;
  const parent = value.split("/").filter(Boolean).slice(0, -1).join("/");
  return parent || ".";
}

function parseProjectFileListing(stdout: string, requestedPath: string): ProjectFileListing {
  let currentPath = requestedPath === "." ? "" : requestedPath;
  const entries = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      if (line.startsWith("cwd=")) {
        currentPath = line.slice(4);
        return [];
      }
      if (!line.startsWith("entry=")) return [];
      const [kind, name, entryPath, size, modifiedAt, git, pkg] = line.slice(6).split("\t");
      if (!name || !entryPath || (kind !== "file" && kind !== "directory")) return [];
      const entry: ProjectFileEntry = {
        kind,
        name,
        path: entryPath,
        size: Number(size) || undefined,
        modifiedAt: Number(modifiedAt) || undefined,
        isGit: git === "1",
        hasPackageJson: pkg === "1"
      };
      return [entry];
    });

  return {
    currentPath,
    parentPath: parentProjectPath(currentPath || "."),
    entries: entries.sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
      return left.name.localeCompare(right.name);
    })
  };
}

export async function listProjectFiles(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  directoryPath: string
): Promise<ProjectFileListing> {
  const relativePath = cleanProjectRelativePath(directoryPath);
  const command = [
    "set +e",
    ...projectConfinementPrelude,
    `REQUESTED=${shellQuote(relativePath)}`,
    'TARGET="./$REQUESTED"',
    'CURRENT="$(project_resolve_inside "$TARGET" 2>/dev/null)"',
    'if [ -z "$CURRENT" ] || [ ! -d "$CURRENT" ]; then printf "not a directory or outside project\\n" >&2; exit 2; fi',
    'cd -P -- "$CURRENT" || exit 2',
    'if [ "$PROJECT_ROOT" = "/" ]; then REL="${CURRENT#/}"; else REL="${CURRENT#$PROJECT_ROOT}"; REL="${REL#/}"; fi',
    'printf "cwd=%s\\n" "$REL"',
    // Per-entry subprocess spawns are the whole cost of this listing on a slow
    // SSH host: realpath is only needed for symlinks ($CURRENT is already
    // physically resolved, so a non-symlink child cannot escape the project),
    // badge checks are shell builtins, and size+mtime come from one stat call.
    'for entry in "$CURRENT"/* "$CURRENT"/.[!.]* "$CURRENT"/..?*; do',
    '  [ -e "$entry" ] || continue;',
    '  name="${entry##*/}"; if [ "$name" = "." ] || [ "$name" = ".." ]; then continue; fi;',
    '  if [ -L "$entry" ]; then entry_real="$(project_resolve_inside "$entry" 2>/dev/null)" || continue; else entry_real="$entry"; fi;',
    '  if [ "$PROJECT_ROOT" = "/" ]; then rel="${entry#/}"; else rel="${entry#$PROJECT_ROOT/}"; fi;',
    '  if [ -d "$entry_real" ]; then',
    '    kind=directory; size=0; mtime=0; git=0; pkg=0;',
    '    [ -d "$entry_real/.git" ] && git=1;',
    '    [ -f "$entry_real/package.json" ] && pkg=1;',
    '  else',
    '    kind=file; git=0; pkg=0;',
    '    meta="$(stat -c "%s %Y" "$entry_real" 2>/dev/null || stat -f "%z %m" "$entry_real" 2>/dev/null || printf "0 0")";',
    '    size="${meta%% *}"; mtime="${meta##* }";',
    '  fi;',
    '  printf "entry=%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n" "$kind" "$name" "$rel" "${size:-0}" "${mtime:-0}" "$git" "$pkg";',
    "done"
  ].join("\n");
  const result = await runProfileCommand(profile, secrets, command);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || "Не удалось открыть папку проекта.");
  }
  return parseProjectFileListing(result.stdout, relativePath);
}

export async function readProjectFile(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  filePath: string
): Promise<ProjectFileContent> {
  const relativePath = cleanProjectRelativePath(filePath);
  const command = [
    "set +e",
    ...projectConfinementPrelude,
    `REQUESTED=${shellQuote(relativePath)}`,
    'TARGET="./$REQUESTED"',
    'TARGET_PATH="$(project_safe_file "$TARGET" 2>/dev/null)"',
    'if [ -z "$TARGET_PATH" ]; then printf "not a file or outside project\\n" >&2; exit 2; fi',
    'SIZE="$(wc -c < "$TARGET_PATH" 2>/dev/null | tr -d " ")";',
    'printf "__CODEX_REMOTE_SECTION__ meta\\n"',
    'printf "size=%s\\n" "${SIZE:-0}"',
    'if [ "${SIZE:-0}" != "0" ] && ! head -c 8192 "$TARGET_PATH" | LC_ALL=C grep -Iq "^"; then printf "binary=1\\n__CODEX_REMOTE_SECTION__ content\\n"; exit 0; fi',
    'printf "binary=0\\n"',
    'printf "__CODEX_REMOTE_SECTION__ content\\n"',
    // Let the transport finish any UTF-8 character starting inside the limit.
    `head -c ${FILE_PREVIEW_BYTES + 3} "$TARGET_PATH"`
  ].join("\n");
  const result = await runProfileCommand(profile, secrets, command);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || "Не удалось прочитать файл.");
  }
  // Only the header is structured; file text can contain whitespace, CRLF
  // or even a section marker. Do not feed the payload to the section parser.
  const marker = "\n__CODEX_REMOTE_SECTION__ content\n";
  const boundary = result.stdout.indexOf(marker);
  if (boundary < 0) throw new Error("Не удалось прочитать содержимое файла.");
  const meta = parseKeyValue(sectionBody(parseSections(result.stdout.slice(0, boundary)), "meta"));
  const size = Number(meta.size) || 0;
  let content = result.stdout.slice(boundary + marker.length);
  const binary = meta.binary === "1" || content.includes("\0");
  const truncated = !binary && (size > FILE_PREVIEW_BYTES || Buffer.byteLength(content) > FILE_PREVIEW_BYTES);
  if (truncated) {
    // Buffer.write never emits a partial UTF-8 character. In particular this
    // also preserves an actual U+FFFD in the source at the end of the preview.
    const prefix = Buffer.allocUnsafe(FILE_PREVIEW_BYTES);
    const written = prefix.write(content, "utf8");
    content = prefix.toString("utf8", 0, written);
  }
  return {
    path: relativePath,
    content: binary ? "" : content,
    size,
    binary,
    truncated
  };
}

function parseMcpList(stdout: string) {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines
    .filter((line) => !/^name\s+/i.test(line) && !/^[-\s]+$/.test(line))
    .map((line) => {
      const [name, ...rest] = line.split(/\s{2,}|\t+/).filter(Boolean);
      return {
        name: name || line,
        status: rest.join(" · ") || undefined,
        raw: line
      };
    });
}

export async function inspectMcpServers(
  profile: CodexProfile,
  secrets: ConnectionSecrets
): Promise<McpStatus> {
  const codexBin = shellQuotePath(profile.codexBin || "codex");
  const command = `${codexBin} mcp list`;
  const result = await runProfileCommand(profile, secrets, command);
  return {
    servers: parseMcpList(result.stdout),
    raw: [result.stdout, result.stderr].filter(Boolean).join("\n").trim(),
    command,
    exitCode: result.exitCode
  };
}

export async function runProjectQuickCommand(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  command: string
) {
  return runProfileCommand(profile, secrets, validateProjectCommand(command));
}

export async function listDirectories(
  input: DirectoryListInput,
  secrets: ConnectionSecrets = {}
): Promise<DirectoryListing> {
  const profile = buildDirectoryProbeProfile(input);
  if (profile.mode === "local") {
    return listLocalDirectories(profile);
  }

  const result = await runProfileCommand(profile, secrets, directoryListCommand);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || `Не удалось открыть ${profile.projectPath}.`);
  }
  return parseRemoteDirectoryListing(result.stdout);
}

export async function checkCodexCli(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  preferences: AppPreferences
): Promise<CodexCliStatus> {
  const command = buildCodexStatusCommand(profile, true);

  const result = await runProfileCommand(profile, secrets, command);
  if (result.exitCode !== 0 && !result.stdout.includes("installed=")) {
    throw new Error(result.stderr.trim() || "Не удалось проверить Codex CLI.");
  }
  return parseCodexCliStatus(profile, preferences, result);
}

export async function preflightCodexCli(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  preferences: AppPreferences,
  signal?: AbortSignal
): Promise<CodexCliStatus> {
  const command = buildCodexStatusCommand(profile, false);

  const result = await runProfileCommand(profile, secrets, command, signal);
  if (result.exitCode !== 0 && !result.stdout.includes("installed=")) {
    throw new Error(result.stderr.trim() || "Не удалось проверить Codex CLI.");
  }
  return parseCodexCliStatus(profile, preferences, result);
}

export async function updateCodexCli(
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  preferences: AppPreferences
) {
  const command = getCodexInstallCommand(profile, preferences);
  const result = await runProfileCommand(profile, secrets, command);
  const status = await checkCodexCli(profile, secrets, preferences);
  const updateError =
    result.exitCode !== 0
      ? (result.stderr.trim() || result.stdout.trim())
      : "";

  return {
    ...status,
    message: updateError
      ? `Команда установки/обновления Codex завершилась ошибкой: ${updateError}`
      : status.message,
    updateExitCode: result.exitCode,
    updateStdout: result.stdout,
    updateStderr: result.stderr
  };
}

// Persistent terminal sessions: unlike runProfileCommand (spawn-and-collect,
// bounded by COMMAND_TIMEOUT_MS), these stay alive across many writes and
// stream output incrementally via callbacks instead of buffering it.
// Local sessions are plain piped bash (no real PTY, so Ctrl+C is delivered by
// signalling the process group, not by forwarding a raw control byte).
// SSH sessions always get a real remote PTY (ssh2 shell() or `ssh -tt`), so a
// raw \x03 byte works there exactly like a normal terminal.
type TerminalSessionHandle = {
  write(data: string): void;
  interrupt(): void;
  close(): void;
};

type TerminalSessionCallbacks = {
  onData(chunk: string): void;
  onExit(code: number | null): void;
  onError(message: string): void;
};

const activeTerminalSessions = new Map<string, TerminalSessionHandle>();

function registerTerminalSession(sessionId: string, handle: TerminalSessionHandle) {
  activeTerminalSessions.get(sessionId)?.close();
  activeTerminalSessions.set(sessionId, handle);
}

function openLocalTerminalSession(
  sessionId: string,
  profile: CodexProfile,
  callbacks: TerminalSessionCallbacks
) {
  const isWindows = process.platform === "win32";
  const bash = isWindows ? findWindowsBash() : "bash";
  if (!bash) {
    callbacks.onError(windowsBashMissingMessage);
    return;
  }

  const child = spawn(bash, [], {
    cwd: expandLocalPath(profile.projectPath),
    windowsHide: true,
    detached: !isWindows,
    env: { ...process.env, TERM: "xterm-256color" }
  });

  readUtf8(child.stdout, callbacks.onData);
  readUtf8(child.stderr, callbacks.onData);
  child.on("error", (error) => callbacks.onError(error.message));
  child.on("close", (code) => {
    activeTerminalSessions.delete(sessionId);
    callbacks.onExit(code);
  });

  registerTerminalSession(sessionId, {
    write: (data) => {
      child.stdin?.write(data);
    },
    interrupt: () => {
      if (isWindows || !child.pid) {
        child.kill("SIGINT");
        return;
      }
      try {
        process.kill(-child.pid, "SIGINT");
      } catch {
        child.kill("SIGINT");
      }
    },
    close: () => {
      if (!isWindows && child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
          return;
        } catch {
          // fall through to plain kill
        }
      }
      child.kill("SIGKILL");
    }
  });
}

function openSsh2TerminalSession(
  sessionId: string,
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  callbacks: TerminalSessionCallbacks
) {
  const { host, username, port } = parseSshTarget(profile.sshTarget, profile.port);
  const client = new Client();
  const cdCommand = `cd ${shellQuotePath(profile.projectPath)}\n`;

  client
    .on("ready", () => {
      client.shell({ term: "xterm-256color" }, (error, stream) => {
        if (error) {
          callbacks.onError(error.message);
          client.end();
          return;
        }
        stream.write(cdCommand);
        readUtf8(stream, callbacks.onData);
        readUtf8(stream.stderr, callbacks.onData);
        stream.on("close", (code: number | null) => {
          activeTerminalSessions.delete(sessionId);
          client.end();
          callbacks.onExit(code);
        });
        registerTerminalSession(sessionId, {
          write: (data) => stream.write(data),
          interrupt: () => stream.write("\x03"),
          close: () => {
            stream.close();
            client.end();
          }
        });
      });
    })
    .on("error", (error) => callbacks.onError(error.message))
    .connect({
      host,
      port,
      username,
      password: secrets.password,
      readyTimeout: 20_000,
      keepaliveInterval: 30_000,
      keepaliveCountMax: 3
    });
}

function openSystemSshTerminalSession(
  sessionId: string,
  profile: CodexProfile,
  callbacks: TerminalSessionCallbacks
) {
  const args = ["-tt", "-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3"];
  if (profile.port) args.push("-p", String(profile.port));
  if (profile.identityFile) args.push("-i", expandLocalPath(profile.identityFile));
  args.push(profile.sshTarget);

  const child = spawn("ssh", args, {
    cwd: process.cwd(),
    env: { ...process.env, TERM: "xterm-256color" }
  });
  const cdCommand = `cd ${shellQuotePath(profile.projectPath)}\n`;
  child.stdin?.write(cdCommand);

  readUtf8(child.stdout, callbacks.onData);
  readUtf8(child.stderr, callbacks.onData);
  child.on("error", (error) => callbacks.onError(error.message));
  child.on("close", (code) => {
    activeTerminalSessions.delete(sessionId);
    callbacks.onExit(code);
  });

  registerTerminalSession(sessionId, {
    write: (data) => {
      child.stdin?.write(data);
    },
    interrupt: () => {
      child.stdin?.write("\x03");
    },
    close: () => {
      child.kill("SIGKILL");
    }
  });
}

export function openTerminalSession(
  sessionId: string,
  profile: CodexProfile,
  secrets: ConnectionSecrets,
  callbacks: TerminalSessionCallbacks
) {
  if (profile.mode === "local") {
    openLocalTerminalSession(sessionId, profile, callbacks);
    return;
  }
  if (secrets.password) {
    openSsh2TerminalSession(sessionId, profile, secrets, callbacks);
    return;
  }
  openSystemSshTerminalSession(sessionId, profile, callbacks);
}

export function writeTerminalSession(sessionId: string, data: string) {
  activeTerminalSessions.get(sessionId)?.write(data);
}

export function interruptTerminalSession(sessionId: string) {
  activeTerminalSessions.get(sessionId)?.interrupt();
}

export function closeTerminalSession(sessionId: string) {
  activeTerminalSessions.get(sessionId)?.close();
  activeTerminalSessions.delete(sessionId);
}
