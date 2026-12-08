import express from "express";
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";

import { CodexBridge, ThreadResumeError } from "./codexBridge";
import { endpointKey } from "./sshEndpoint";
import {
  AgentsRevisionConflictError,
  GitPushBranchConflictError,
  commitProjectChanges,
  createProjectCheckpoint,
  getProjectGitStatus,
  inspectProjectRuntime,
  listProjectBranches,
  pushCurrentBranch,
  readRootAgentsFile,
  stageProjectPaths,
  unstageProjectPaths,
  writeRootAgentsFile
} from "./projectTools";
import {
  deleteProfile,
  exportProfileBundle,
  getProfile,
  getProfileForConnection,
  getPreferences,
  getThreadMetadata,
  moveProfileThread,
  importProfileBundle,
  listProfiles,
  saveThreadMetadata,
  savePreferences,
  saveProfile
} from "./profiles";
import {
  checkCodexCli,
  closeTerminalSession,
  inspectMcpServers,
  inspectProjectHealth,
  interruptTerminalSession,
  listProjectFiles,
  listDirectories,
  openTerminalSession,
  preflightCodexCli,
  readProjectFile,
  readProjectDiff,
  runProjectQuickCommand,
  searchProjectFiles,
  searchProjectFileContents,
  updateCodexCli,
  writeTerminalSession
} from "./remoteExec";
import {
  deleteProfileSecret,
  getSecretStatus,
  readProfileSecret,
  saveProfileSecret
} from "./secrets";
import type { AppUpdateStatus } from "./types";
import type { CodexProfile, ConnectionSecrets, ReviewTarget, TurnModelOptions, UserInput, ViewCorrelation } from "./types";

type StartServerOptions = {
  host?: string;
  port?: number;
  root?: string;
  isProduction?: boolean;
};

type ServerHandle = {
  app: express.Express;
  httpServer: Server;
  url: string;
  close: () => Promise<void>;
};

class ProfileTargetInUseError extends Error {
  constructor() {
    super("Чтобы изменить папку или параметры подключения, сначала отключите этот проект во всех окнах.");
  }
}

function send(ws: WebSocket, payload: unknown) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isLoopbackHostname(value: string) {
  const hostname = value.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function isAllowedLocalRequest(hostHeader?: string, originHeader?: string) {
  const hostValue = (hostHeader || "").trim();
  const hostname = hostValue.startsWith("[")
    ? hostValue.slice(1, hostValue.indexOf("]"))
    : hostValue.split(":")[0];
  if (!isLoopbackHostname(hostname)) return false;
  if (!originHeader) return true;
  try {
    return isLoopbackHostname(new URL(originHeader).hostname);
  } catch {
    return false;
  }
}

function resolvePassword(profile: CodexProfile, value: unknown, enteredFor: unknown) {
  if (profile.mode !== "ssh") return undefined;
  if (value && enteredFor !== undefined && enteredFor !== endpointKey(profile)) {
    throw new Error("SSH-подключение изменилось. Откройте профиль заново.");
  }
  return typeof value === "string" && value.length ? value : readProfileSecret(profile);
}

async function getProfileWithSecrets(body: Record<string, unknown> = {}) {
  const profileId = typeof body.profileId === "string" ? body.profileId : "";
  if (!profileId) throw new Error("profileId is required.");

  const profile = await getProfile(profileId);
  if (!profile) throw new Error("Profile not found.");

  return {
    profile,
    secrets: {
      password: await resolvePassword(profile, body.password, body.passwordEndpoint)
    }
  };
}

function compareVersions(left: string, right: string) {
  const parse = (version: string) => {
    const match = /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
    if (!match) throw new Error("Неизвестный формат версии релиза.");
    const core = match[1].split("."), pre = match[2]?.split(".") || [];
    if ([...core, ...pre].some(part => /^0\d+$/.test(part))) throw new Error("Неизвестный формат версии релиза.");
    return { core, pre };
  };
  // Decimal identifiers have no leading zeroes, so length then lexical
  // order compares them without losing precision.
  const numeric = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  const a = parse(left), b = parse(right);
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return numeric(a.core[i], b.core[i]);
  if (!a.pre.length || !b.pre.length) return Number(!a.pre.length) - Number(!b.pre.length);
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === y) continue;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn) return numeric(x, y);
    return xn !== yn ? (xn ? -1 : 1) : x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

async function readAppVersion(root: string) {
  const raw = await readFile(path.join(root, "package.json"), "utf8");
  const parsed = JSON.parse(raw) as { version?: string };
  return parsed.version || "0.0.0";
}

async function checkAppUpdate(root: string, channel: "stable" | "preview" = "stable"): Promise<AppUpdateStatus> {
  const current = await readAppVersion(root);
  const fallbackUrl = "https://github.com/rub1kub/codex-remote-console/releases";
  const includePrerelease = channel === "preview";
  try {
    const url = includePrerelease
      ? "https://api.github.com/repos/rub1kub/codex-remote-console/releases?per_page=20"
      : "https://api.github.com/repos/rub1kub/codex-remote-console/releases/latest";
    const result = await fetch(url, {
      headers: { Accept: "application/vnd.github+json" }
    });
    if (!result.ok) throw new Error(`GitHub returned ${result.status}`);
    const data = await result.json() as { tag_name?: string; html_url?: string; draft?: boolean } | Array<{ tag_name?: string; html_url?: string; draft?: boolean }>;
    const release = Array.isArray(data)
      ? data.find((item) => !item.draft)
      : data;
    const latest = release?.tag_name?.replace(/^v/, "");
    if (!latest) throw new Error("В этом канале не найден опубликованный релиз.");
    return {
      current,
      latest,
      updateAvailable: compareVersions(current, latest) < 0,
      releaseUrl: release?.html_url || fallbackUrl
    };
  } catch (error) {
    return {
      current,
      latest: current,
      updateAvailable: false,
      releaseUrl: fallbackUrl,
      error: error instanceof Error ? error.message : "Не удалось проверить релиз."
    };
  }
}

export async function startServer(
  options: StartServerOptions = {}
): Promise<ServerHandle> {
  const root = options.root ?? process.cwd();
  const port = options.port ?? Number(process.env.PORT ?? 5173);
  const host = options.host ?? "127.0.0.1";
  const isProduction =
    options.isProduction ?? process.env.NODE_ENV === "production";

  const app = express();
  // Reserve the profile during preflight as well as for the open bridge.
  const liveProfiles = new Map<WebSocket, string>();
  app.use((request, response, next) => {
    if (!isAllowedLocalRequest(request.headers.host, request.headers.origin)) {
      response.status(403).json({ error: "Local request required." });
      return;
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Frame-Options", "DENY");
    next();
  });
  app.use(express.json({ limit: "25mb" }));

  app.get("/api/health", (_request, response) => {
    response.json({ ok: true });
  });

  app.get("/api/profiles", async (_request, response, next) => {
    try {
      response.json({ profiles: await listProfiles() });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/profiles/export", async (_request, response, next) => {
    try {
      response.json({ bundle: await exportProfileBundle() });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/profiles/import", async (request, response, next) => {
    try {
      response.json(await importProfileBundle(request.body?.bundle));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/preferences", async (_request, response, next) => {
    try {
      response.json({ preferences: await getPreferences() });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/app-update", async (request, response, next) => {
    try {
      const channel = request.query.channel ?? (await getPreferences()).appUpdateChannel;
      if (channel !== "stable" && channel !== "preview") {
        response.status(400).json({ error: "Неизвестный канал обновлений." });
        return;
      }
      response.json({ update: await checkAppUpdate(root, channel) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/secrets", async (_request, response, next) => {
    try {
      response.json({ secrets: await getSecretStatus() });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/secrets/:profileId", async (request, response, next) => {
    try {
      const profile = await getProfile(request.params.profileId);
      if (!profile) { response.status(404).json({ error: "Проект не найден." }); return; }
      if (request.headers["if-match"] && request.headers["if-match"] !== JSON.stringify(profile.updatedAt)) {
        response.status(412).json({ error: "Проект уже изменён в другом окне." }); return;
      }
      const password = typeof request.body?.password === "string" ? request.body.password : "";
      response.json({ secrets: await saveProfileSecret(profile, password) });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/secrets/:profileId", async (request, response, next) => {
    try {
      response.json({ secrets: await deleteProfileSecret(request.params.profileId) });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/preferences", async (request, response, next) => {
    try {
      response.json({ preferences: await savePreferences(request.body) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/thread-metadata", async (_request, response, next) => {
    try {
      response.json(await getThreadMetadata());
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/profiles/:id/thread-order", async (request, response, next) => {
    try {
      response.json({ order: await moveProfileThread(request.params.id, request.body) });
    } catch (error) { next(error); }
  });

  app.patch("/api/thread-metadata/:threadId", async (request, response, next) => {
    try {
      response.json({
        metadata: await saveThreadMetadata(request.params.threadId, request.body ?? {})
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/directories", async (request, response, next) => {
    try {
      const { password, profileId, ...input } = request.body ?? {};
      const saved = !password && input.mode === "ssh" && typeof profileId === "string" ? await getProfile(profileId) : undefined;
      const sameDestination = saved?.mode === "ssh" && typeof input.sshTarget === "string" &&
        endpointKey(saved) === endpointKey({ mode: "ssh", sshTarget: input.sshTarget, port: input.port });
      response.json({
        listing: await listDirectories(input, {
          password: typeof password === "string" && password ? password : sameDestination ? await readProfileSecret(saved) : undefined
        })
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/health", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      response.json({ health: await inspectProjectHealth(profile, secrets) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/git/status", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      response.json({ status: await getProjectGitStatus(profile, secrets) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/git/branches", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      response.json({ branches: await listProjectBranches(profile, secrets) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/git/stage", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const paths = Array.isArray(request.body?.paths)
        ? request.body.paths.filter((value: unknown): value is string => typeof value === "string")
        : [];
      response.json({ status: await stageProjectPaths(profile, secrets, paths) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/git/unstage", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const paths = Array.isArray(request.body?.paths)
        ? request.body.paths.filter((value: unknown): value is string => typeof value === "string")
        : [];
      response.json({ status: await unstageProjectPaths(profile, secrets, paths) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/git/commit", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const message = typeof request.body?.message === "string" ? request.body.message : "";
      response.json({ commit: await commitProjectChanges(profile, secrets, message) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/git/push", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      response.json({ push: await pushCurrentBranch(profile, secrets, request.body?.expectedBranch) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/checkpoint", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const label = typeof request.body?.label === "string" ? request.body.label : "";
      response.json({ checkpoint: await createProjectCheckpoint(profile, secrets, label) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/runtime", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      response.json({ runtime: await inspectProjectRuntime(profile, secrets) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/instructions", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      response.json({ file: await readRootAgentsFile(profile, secrets) });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/project/instructions", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const content = typeof request.body?.content === "string" ? request.body.content : "";
      const expectedRevision = typeof request.body?.expectedRevision === "string"
        ? request.body.expectedRevision
        : "";
      response.json({
        file: await writeRootAgentsFile(profile, secrets, content, expectedRevision)
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/diff", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const files = Array.isArray(request.body?.files)
        ? request.body.files.filter((file: unknown): file is string => typeof file === "string")
        : [];
      response.json({ diff: await readProjectDiff(profile, secrets, files) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/tree", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const directoryPath = typeof request.body?.path === "string" ? request.body.path : ".";
      response.json({ listing: await listProjectFiles(profile, secrets, directoryPath) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/file", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const filePath = typeof request.body?.path === "string" ? request.body.path : "";
      response.json({ file: await readProjectFile(profile, secrets, filePath) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/files", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const query = typeof request.body?.query === "string" ? request.body.query : "";
      response.json({ files: await searchProjectFiles(profile, secrets, query) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/search-content", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const query = typeof request.body?.query === "string" ? request.body.query : "";
      response.json({ matches: await searchProjectFileContents(profile, secrets, query) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/project/command", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      const command = typeof request.body?.command === "string" ? request.body.command : "";
      response.json({ result: await runProjectQuickCommand(profile, secrets, command) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/codex/mcp", async (request, response, next) => {
    try {
      const { profile, secrets } = await getProfileWithSecrets(request.body ?? {});
      response.json({ mcp: await inspectMcpServers(profile, secrets) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/profiles", async (request, response, next) => {
    try {
      response.status(201).json({ profile: await saveProfile(request.body) });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/profiles/:id", async (request, response, next) => {
    try {
      const profile = await saveProfile(request.body, request.params.id, (previous, nextProfile) => {
        const targetChanged = previous.projectPath !== nextProfile.projectPath ||
          endpointKey(previous) !== endpointKey(nextProfile) ||
          (nextProfile.mode === "ssh" && previous.identityFile !== nextProfile.identityFile);
        if (targetChanged && Array.from(liveProfiles.values()).includes(previous.id)) throw new ProfileTargetInUseError();
      });
      response.json({ profile });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/profiles/:id", async (request, response, next) => {
    try {
      response.json({ deleted: await deleteProfile(request.params.id) });
    } catch (error) {
      next(error);
    }
  });

  const httpServer = createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
    verifyClient: ({ req }, done) => {
      done(isAllowedLocalRequest(req.headers.host, req.headers.origin), 403, "Local request required.");
    }
  });

  wss.on("connection", (ws) => {
    let connectionEpoch = 0;
    let connectingPreflight: AbortController | undefined;
    let bridge: CodexBridge | undefined;
    let connectedProfile: CodexProfile | undefined;
    let connectedSecrets: ConnectionSecrets | undefined;
    const terminalSessionIds = new Set<string>();

    const wireBridge = (nextBridge: CodexBridge, viewId?: number) => {
      nextBridge.on("notification", (message) => {
        if (bridge !== nextBridge) return;
        send(ws, { type: "notification", message });
      });
      nextBridge.on("accountRateLimits", result => {
        if (bridge === nextBridge && connectedProfile) send(ws, { type: "accountRateLimits", result });
      });
      nextBridge.on("stderr", (line) => {
        if (bridge !== nextBridge) return;
        send(ws, { type: "log", line });
      });
      nextBridge.on("status", (status) => {
        if (bridge !== nextBridge) return;
        send(ws, { type: "codexStatus", status, viewId });
        if (status === "closed" || status.startsWith("error:")) {
          bridge = undefined;
          liveProfiles.delete(ws);
          send(ws, { type: "connection", status: "idle", viewId });
        }
      });
    };

    const closeBridge = () => {
      connectingPreflight?.abort();
      connectingPreflight = undefined;
      const previous = bridge;
      bridge = undefined;
      liveProfiles.delete(ws);
      previous?.dispose();
      connectedProfile = undefined;
      connectedSecrets = undefined;
      terminalSessionIds.forEach((sessionId) => closeTerminalSession(sessionId));
      terminalSessionIds.clear();
    };

    const publishAccountRateLimits = async (currentBridge: CodexBridge, reply: (payload: Record<string, unknown>) => void) => {
      try {
        const result = await currentBridge.readAccountRateLimits();
        if (bridge === currentBridge) reply({ type: "accountRateLimits", result });
      } catch (error) {
        if (bridge === currentBridge) reply({
          type: "accountRateLimits",
          result: null,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    };

    const publishModels = async (currentBridge: CodexBridge) => {
      try {
        const result = await currentBridge.listModels();
        if (bridge === currentBridge) send(ws, { type: "models", result });
      } catch (error) {
        if (bridge !== currentBridge) return;
        send(ws, {
          type: "models",
          result: { data: [], nextCursor: null },
          error: error instanceof Error ? error.message : String(error)
        });
      }
    };

    ws.on("close", () => { connectionEpoch++; closeBridge(); });

    ws.on("message", async (raw) => {
      let messageType = "";
      let archiveThreadId: string | undefined;
      let epoch = connectionEpoch;
      let viewId: number | undefined;
      let clientTaskId: string | undefined;
      const reply = (payload: Record<string, unknown>) => {
        if (epoch === connectionEpoch) send(ws, { ...payload, viewId, clientTaskId });
      };
      try {
        const message = JSON.parse(raw.toString("utf8")) as ViewCorrelation & TurnModelOptions & {
          type: string;
          profileId?: string;
          password?: string;
          passwordEndpoint?: string;
          threadId?: string;
          expectedTurnId?: string;
          text?: string;
          searchTerm?: string;
          archived?: boolean;
          cursor?: string;
          clientListsThreads?: boolean;
          input?: UserInput[];
          requestId?: number | string;
          result?: unknown;
          target?: ReviewTarget;
          forceReload?: boolean;
          sessionId?: string;
          data?: string;
        };
        messageType = message.type;
        const model = typeof message.model === "string" ? message.model.trim() || null : message.model === null ? null : undefined;
        if ((messageType === "archiveThread" || messageType === "unarchiveThread") && typeof message.threadId === "string") {
          archiveThreadId = message.threadId;
        }
        if ((message.type === "sendMessage" || message.type === "reviewStart") && typeof message.clientTaskId === "string") clientTaskId = message.clientTaskId;
        if (typeof message.viewId === "number") viewId = message.viewId;

        if (message.type === "connect") {
          epoch = ++connectionEpoch;
          closeBridge();
          if (!message.profileId) throw new Error("profileId is required.");
          liveProfiles.set(ws, message.profileId);
          const profile = await getProfileForConnection(message.profileId);
          if (epoch !== connectionEpoch) return;
          if (!profile) throw new Error("Profile not found.");

          const secrets = {
            password: await resolvePassword(profile, message.password, message.passwordEndpoint)
          };
          const preferences = await getPreferences();
          if (epoch !== connectionEpoch) return;
          reply({ type: "connection", status: "connecting", profile });
          const preflightAbort = new AbortController();
          connectingPreflight = preflightAbort;
          const preflight = await preflightCodexCli(
            profile,
            secrets,
            preferences,
            preflightAbort.signal
          );
          if (epoch !== connectionEpoch) return;
          connectingPreflight = undefined;
          reply({
            type: "codexCli",
            phase: "checked",
            profileId: profile.id,
            result: preflight
          });
          if (preflight.missing || preflight.broken) {
            throw new Error(preflight.message || "Codex CLI не найден.");
          }
          const current = new CodexBridge(profile, secrets);
          bridge = current;
          wireBridge(current, viewId);
          await current.start();
          if (epoch !== connectionEpoch || bridge !== current) return;
          connectedProfile = profile;
          connectedSecrets = secrets;
          reply({ type: "connection", status: "connected", profile });
          void publishModels(current);
          if (!message.clientListsThreads) reply({
            type: "threads",
            result: await current.listThreads({
              limit: preferences.historyLimit
            })
          });
          // Account-level and best-effort: older CLI builds may not support
          // this method, and it must never block or fail the connection.
          void publishAccountRateLimits(current, reply);
          return;
        }

        if (message.type === "checkCodexCli") {
          if (!message.profileId) throw new Error("profileId is required.");
          const profile = await getProfile(message.profileId);
          if (!profile) throw new Error("Profile not found.");
          reply({
            type: "codexCli",
            phase: "checking",
            profileId: profile.id,
            result: null
          });
          reply({
            type: "codexCli",
            phase: "checked",
            profileId: profile.id,
            result: await checkCodexCli(
              profile,
              { password: await resolvePassword(profile, message.password, message.passwordEndpoint) },
              await getPreferences()
            )
          });
          return;
        }

        if (message.type === "updateCodexCli") {
          if (!message.profileId) throw new Error("profileId is required.");
          const profile = await getProfile(message.profileId);
          if (!profile) throw new Error("Profile not found.");
          reply({
            type: "codexCli",
            phase: "updating",
            profileId: profile.id,
            result: null
          });
          reply({
            type: "codexCli",
            phase: "updated",
            profileId: profile.id,
            result: await updateCodexCli(
              profile,
              { password: await resolvePassword(profile, message.password, message.passwordEndpoint) },
              await getPreferences()
            )
          });
          return;
        }

        if (message.type === "disconnect") {
          epoch = ++connectionEpoch;
          closeBridge();
          reply({ type: "connection", status: "idle" });
          return;
        }

        if (!bridge) {
          throw new Error("Connect to a profile first.");
        }

        if (message.type === "listModels") {
          await publishModels(bridge);
        } else if (message.type === "listThreads") {
          reply({
            type: "threads",
            result: await bridge.listThreads({
              searchTerm: message.searchTerm,
              archived: Boolean(message.archived),
              limit: (await getPreferences()).historyLimit
            })
          });
        } else if (message.type === "newThread") {
          reply({ type: "thread", result: await bridge.startThread(model) });
        } else if (message.type === "readThread") {
          if (!message.threadId) throw new Error("threadId is required.");
          reply({
            type: "thread",
            result: await bridge.readThread(message.threadId)
          });
        } else if (message.type === "olderTurns") {
          if (!message.threadId || typeof message.cursor !== "string" || !message.cursor) throw new Error("threadId and cursor are required.");
          reply({ type: "olderTurns", threadId: message.threadId, result: await bridge.readThreadTurns(message.threadId, message.cursor) });
        } else if (message.type === "deleteThread") {
          if (!message.threadId) throw new Error("threadId is required.");
          await bridge.deleteThread(message.threadId);
          reply({
            type: "threadDeleted",
            threadId: message.threadId,
            archived: false
          });
        } else if (message.type === "archiveThread") {
          if (!message.threadId) throw new Error("threadId is required.");
          try {
            await bridge.archiveThread(message.threadId);
            reply({
              type: "threadDeleted",
              threadId: message.threadId,
              archived: true
            });
          } catch (error) {
            reply({
              type: "threadDeleted",
              threadId: message.threadId,
              archived: false,
              archiveError: error instanceof Error ? error.message : String(error)
            });
          }
        } else if (message.type === "forkThread") {
          if (!message.threadId) throw new Error("threadId is required.");
          reply({
            type: "thread",
            result: await bridge.forkThread(message.threadId, model)
          });
        } else if (message.type === "compactThread") {
          if (!message.threadId) throw new Error("threadId is required.");
          reply({ type: "turn", result: await bridge.compactThread(message.threadId) });
        } else if (message.type === "unarchiveThread") {
          if (!message.threadId) throw new Error("threadId is required.");
          await bridge.unarchiveThread(message.threadId);
          reply({
            type: "threadDeleted",
            threadId: message.threadId,
            restored: true,
            archived: false
          });
        } else if (message.type === "resumeThread") {
          if (!message.threadId) throw new Error("threadId is required.");
          reply({
            type: "thread",
            result: await bridge.resumeThread(message.threadId, false, model)
          });
        } else if (message.type === "reviewStart") {
          if (!message.target) throw new Error("review target is required.");
          reply({
            type: "turn",
            result: await bridge.startReview(message.target, message.threadId)
          });
        } else if (message.type === "respondRequest") {
          if (message.requestId === undefined) throw new Error("requestId is required.");
          bridge.respondRequest(message.requestId, message.result ?? {});
        } else if (message.type === "sendMessage") {
          const text = message.text ?? "";
          const input = Array.isArray(message.input) ? message.input : [];
          if (!text.trim() && input.length === 0) throw new Error("Message is empty.");
          reply({
            type: "turn",
            result: await bridge.sendTurn(text, message.threadId, input, {
              model,
              effort: typeof message.effort === "string" ? message.effort : null,
              serviceTier: typeof message.serviceTier === "string" ? message.serviceTier : null
            })
          });
        } else if (message.type === "steerTurn") {
          if (!message.threadId || !message.expectedTurnId || !message.text?.trim()) throw new Error("Для уточнения нужны чат, активный шаг и текст.");
          await bridge.steerTurn(message.threadId, message.expectedTurnId, message.text);
          reply({ type: "steered", threadId: message.threadId, turnId: message.expectedTurnId });
        } else if (message.type === "interrupt") {
          if (!message.threadId || !message.expectedTurnId) throw new Error("Для остановки нужны чат и активный шаг.");
          reply({ type: "interrupt", result: await bridge.interrupt(message.threadId, message.expectedTurnId) });
        } else if (message.type === "accountRateLimits") {
          await publishAccountRateLimits(bridge, reply);
        } else if (message.type === "listSkills") {
          try {
            reply({ type: "skills", result: await bridge.listSkills(Boolean(message.forceReload)) });
          } catch (error) {
            reply({
              type: "skills",
              result: null,
              error: error instanceof Error ? error.message : String(error)
            });
          }
        } else if (message.type === "mcpServerStatus") {
          try {
            reply({ type: "mcpServerStatus", result: await bridge.listMcpServerStatus() });
          } catch (error) {
            reply({
              type: "mcpServerStatus",
              result: null,
              error: error instanceof Error ? error.message : String(error)
            });
          }
        } else if (message.type === "terminalOpen") {
          if (!message.sessionId) throw new Error("sessionId is required.");
          if (!connectedProfile || !connectedSecrets) throw new Error("Connect to a profile first.");
          const sessionId = message.sessionId;
          terminalSessionIds.add(sessionId);
          openTerminalSession(sessionId, connectedProfile, connectedSecrets, {
            onData: (data) => reply({ type: "terminalOutput", sessionId, data }),
            onExit: (code) => {
              terminalSessionIds.delete(sessionId);
              reply({ type: "terminalExit", sessionId, code });
            },
            onError: (errorMessage) => {
              terminalSessionIds.delete(sessionId);
              reply({ type: "terminalError", sessionId, message: errorMessage });
            }
          });
        } else if (message.type === "terminalWrite") {
          if (!message.sessionId) throw new Error("sessionId is required.");
          writeTerminalSession(message.sessionId, message.data ?? "");
        } else if (message.type === "terminalInterrupt") {
          if (!message.sessionId) throw new Error("sessionId is required.");
          interruptTerminalSession(message.sessionId);
        } else if (message.type === "terminalClose") {
          if (!message.sessionId) throw new Error("sessionId is required.");
          terminalSessionIds.delete(message.sessionId);
          closeTerminalSession(message.sessionId);
        }
      } catch (error) {
        if (epoch !== connectionEpoch) return;
        if (messageType === "connect") {
          closeBridge();
          reply({ type: "connection", status: "idle" });
        }
        reply({
          type: "error",
          operation: messageType,
          threadId: archiveThreadId,
          notSent: messageType === "sendMessage" && error instanceof ThreadResumeError || undefined,
          message: error instanceof Error ? error.message : String(error)
        });
      }
    });
  });

  if (isProduction) {
    app.use(express.static(path.join(root, "dist")));
    app.get("*", (_request, response) => {
      response.sendFile(path.join(root, "dist", "index.html"));
    });
  } else {
    const importRuntime = new Function(
      "specifier",
      "return import(specifier)"
    ) as (specifier: string) => Promise<any>;
    const vite = await importRuntime("vite");
    const viteServer = await vite.createServer({
      root,
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(viteServer.middlewares);
  }

  app.use(
    (
      error: Error,
      _request: express.Request,
      response: express.Response,
      _next: express.NextFunction
    ) => {
      if (error instanceof AgentsRevisionConflictError) {
        response.status(409).json({
          error: error.message,
          currentRevision: error.currentRevision
        });
        return;
      }
      if (error instanceof GitPushBranchConflictError || error instanceof ProfileTargetInUseError) {
        response.status(409).json({ error: error.message });
        return;
      }
      response.status(400).json({ error: error.message });
    }
  );

  return new Promise((resolve) => {
    httpServer.listen(port, host, () => {
      const address = httpServer.address();
      const actualPort =
        typeof address === "object" && address ? address.port : port;
      const url = `http://${host}:${actualPort}`;
      console.log(`Codex Remote listening on ${url}`);
      resolve({
        app,
        httpServer,
        url,
        close: () =>
          new Promise<void>((closeResolve, closeReject) => {
            wss.close();
            httpServer.close((error) => {
              if (error) closeReject(error);
              else closeResolve();
            });
          })
      });
    });
  });
}

if (!process.env.CODEX_REMOTE_NO_AUTOSTART) {
  startServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
