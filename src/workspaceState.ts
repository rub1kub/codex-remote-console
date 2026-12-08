import { uiStorage, type UiStorage } from "./uiStorage";

export const WORKSPACE_STATE_VERSION = 1 as const;
export const WORKSPACE_STATE_STORAGE_KEY = "codex-remote-workspace-state";

export type WorkspaceChatTab = {
  profileId: string;
  threadId: string;
  title: string;
  path: string;
};

export type WorkspaceChatDraft = {
  text: string;
  updatedAt: number;
};

export type WorkspaceTaskStatus =
  | "running"
  | "completed"
  | "failed"
  | "interrupted"
  | "unconfirmed"
  | "waiting";

export type WorkspaceTaskMetrics = {
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  filesChanged?: number;
  commandsRun?: number;
};

export type WorkspaceTaskCheckpoint = {
  id: string;
  ref: string;
  commit: string;
  baseCommit?: string;
  branch?: string;
  dirtyFiles: number;
  createdAt: string;
};

export type WorkspaceTaskRecord = {
  id: string;
  profileId: string;
  threadId?: string;
  chatTitle?: string;
  title: string;
  path?: string;
  status: WorkspaceTaskStatus;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  metrics?: WorkspaceTaskMetrics;
  checkpoint?: WorkspaceTaskCheckpoint;
  summary?: string;
  unread: boolean;
};

export type WorkspaceState = {
  openTabs: WorkspaceChatTab[];
  activeChatKey: string | null;
  drafts: Record<string, WorkspaceChatDraft>;
  tasks: WorkspaceTaskRecord[];
};

export type WorkspaceStateUpdateResult = {
  state: WorkspaceState;
  persisted: boolean;
};

type StoredWorkspaceState = {
  version: typeof WORKSPACE_STATE_VERSION;
  desktopRunId?: string;
  data: WorkspaceState;
};

const MAX_TABS = 40;
const MAX_DRAFTS = 250;
const MAX_TASKS = 500;
const MAX_LABEL_LENGTH = 500;
const MAX_PATH_LENGTH = 4_096;
const MAX_DRAFT_LENGTH = 200_000;
const MAX_SUMMARY_LENGTH = 20_000;
const taskStatuses = new Set<WorkspaceTaskStatus>([
  "running",
  "completed",
  "failed",
  "interrupted",
  "unconfirmed",
  "waiting"
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value: unknown, maxLength: number, allowEmpty = false) {
  if (typeof value !== "string") return undefined;
  const clean = value.trim();
  if (!clean && !allowEmpty) return undefined;
  return (allowEmpty ? value : clean).slice(0, maxLength);
}

function cleanNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function browserStorage(): UiStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return uiStorage();
  } catch {
    return null;
  }
}

function parseTab(value: unknown): WorkspaceChatTab | null {
  if (!isRecord(value)) return null;
  const profileId = cleanString(value.profileId, MAX_LABEL_LENGTH);
  const threadId = cleanString(value.threadId, MAX_LABEL_LENGTH);
  const title = cleanString(value.title, MAX_LABEL_LENGTH);
  const path = cleanString(value.path, MAX_PATH_LENGTH);
  return profileId && threadId && title && path
    ? { profileId, threadId, title, path }
    : null;
}

function parseDraft(value: unknown): WorkspaceChatDraft | null {
  if (!isRecord(value)) return null;
  const text = cleanString(value.text, MAX_DRAFT_LENGTH, true);
  const updatedAt = cleanNumber(value.updatedAt);
  return text !== undefined && updatedAt !== undefined ? { text, updatedAt } : null;
}

function parseMetrics(value: unknown): WorkspaceTaskMetrics | undefined {
  if (!isRecord(value)) return undefined;
  const metrics: WorkspaceTaskMetrics = {};
  const keys = [
    "durationMs",
    "inputTokens",
    "outputTokens",
    "totalTokens",
    "filesChanged",
    "commandsRun"
  ] as const;
  for (const key of keys) {
    const metric = cleanNumber(value[key]);
    if (metric !== undefined) metrics[key] = metric;
  }
  return Object.keys(metrics).length ? metrics : undefined;
}

function parseCheckpoint(value: unknown): WorkspaceTaskCheckpoint | undefined {
  if (!isRecord(value)) return undefined;
  const id = cleanString(value.id, MAX_LABEL_LENGTH);
  const ref = cleanString(value.ref, MAX_PATH_LENGTH);
  const commit = cleanString(value.commit, 128);
  const createdAt = cleanString(value.createdAt, 128);
  const dirtyFiles = cleanNumber(value.dirtyFiles);
  if (!id || !ref || !commit || !createdAt || dirtyFiles === undefined) return undefined;
  const checkpoint: WorkspaceTaskCheckpoint = { id, ref, commit, createdAt, dirtyFiles };
  const baseCommit = cleanString(value.baseCommit, 128);
  const branch = cleanString(value.branch, MAX_LABEL_LENGTH);
  if (baseCommit) checkpoint.baseCommit = baseCommit;
  if (branch) checkpoint.branch = branch;
  return checkpoint;
}

function parseTask(value: unknown): WorkspaceTaskRecord | null {
  if (!isRecord(value)) return null;
  const id = cleanString(value.id, MAX_LABEL_LENGTH);
  const profileId = cleanString(value.profileId, MAX_LABEL_LENGTH);
  const title = cleanString(value.title, MAX_LABEL_LENGTH);
  const createdAt = cleanNumber(value.createdAt);
  const updatedAt = cleanNumber(value.updatedAt);
  const status = typeof value.status === "string" && taskStatuses.has(value.status as WorkspaceTaskStatus)
    ? value.status as WorkspaceTaskStatus
    : undefined;
  if (!id || !profileId || !title || createdAt === undefined || updatedAt === undefined || !status) {
    return null;
  }

  const task: WorkspaceTaskRecord = {
    id,
    profileId,
    title,
    status,
    createdAt,
    updatedAt,
    unread: value.unread === true
  };
  const threadId = cleanString(value.threadId, MAX_LABEL_LENGTH);
  const path = cleanString(value.path, MAX_PATH_LENGTH);
  const startedAt = cleanNumber(value.startedAt);
  const completedAt = cleanNumber(value.completedAt);
  const metrics = parseMetrics(value.metrics);
  const checkpoint = parseCheckpoint(value.checkpoint);
  const summary = cleanString(value.summary, MAX_SUMMARY_LENGTH);
  if (threadId) {
    task.threadId = threadId;
    const chatTitle = cleanString(value.chatTitle, MAX_LABEL_LENGTH);
    if (chatTitle) task.chatTitle = chatTitle;
  }
  if (path) task.path = path;
  if (startedAt !== undefined) task.startedAt = startedAt;
  if (completedAt !== undefined) task.completedAt = completedAt;
  if (metrics) task.metrics = metrics;
  if (checkpoint) task.checkpoint = checkpoint;
  if (summary) task.summary = summary;
  return task;
}

function sanitizeWorkspaceState(value: unknown): WorkspaceState {
  if (!isRecord(value)) return createEmptyWorkspaceState();

  const openTabs: WorkspaceChatTab[] = [];
  const tabKeys = new Set<string>();
  if (Array.isArray(value.openTabs)) {
    for (const candidate of value.openTabs) {
      const tab = parseTab(candidate);
      if (!tab) continue;
      const key = workspaceChatKey(tab.profileId, tab.threadId);
      if (tabKeys.has(key)) continue;
      openTabs.push(tab);
      tabKeys.add(key);
      if (openTabs.length >= MAX_TABS) break;
    }
  }

  const drafts: Record<string, WorkspaceChatDraft> = {};
  if (isRecord(value.drafts)) {
    for (const [key, candidate] of Object.entries(value.drafts).slice(0, MAX_DRAFTS)) {
      const cleanKey = cleanString(key, MAX_LABEL_LENGTH * 2);
      const draft = parseDraft(candidate);
      if (cleanKey && draft) drafts[cleanKey] = draft;
    }
  }

  const tasks: WorkspaceTaskRecord[] = [];
  const taskIds = new Set<string>();
  if (Array.isArray(value.tasks)) {
    for (const candidate of value.tasks) {
      const task = parseTask(candidate);
      if (!task || taskIds.has(task.id)) continue;
      tasks.push(task);
      taskIds.add(task.id);
      if (tasks.length >= MAX_TASKS) break;
    }
  }

  const activeChatKey = typeof value.activeChatKey === "string" && tabKeys.has(value.activeChatKey)
    ? value.activeChatKey
    : null;
  return { openTabs, activeChatKey, drafts, tasks };
}

export function createEmptyWorkspaceState(): WorkspaceState {
  return { openTabs: [], activeChatKey: null, drafts: {}, tasks: [] };
}

export function workspaceChatKey(profileId: string, threadId: string) {
  return `${encodeURIComponent(profileId)}:${encodeURIComponent(threadId)}`;
}

export function loadWorkspaceState(storage?: UiStorage | null): WorkspaceState {
  if (storage === undefined) return openWorkspaceView().initial;
  try { return decodeWorkspaceState(storage?.getItem(WORKSPACE_STATE_STORAGE_KEY) ?? null); }
  catch { return createEmptyWorkspaceState(); }
}

function decodeWorkspaceState(raw: string | null, desktopRunId?: string): WorkspaceState {
  try {
    if (!raw) return createEmptyWorkspaceState();
    const stored: unknown = JSON.parse(raw);
    if (!isRecord(stored) || stored.version !== WORKSPACE_STATE_VERSION) {
      return createEmptyWorkspaceState();
    }
    const state = sanitizeWorkspaceState(stored.data);
    if (desktopRunId && stored.desktopRunId !== desktopRunId) {
      state.tasks = state.tasks.map(task => {
        if (task.status !== "running" && task.status !== "waiting") return task;
        // A queued item has never started; an approval wait belongs to an actual turn.
        if (task.status === "waiting" && task.startedAt === undefined) {
          return { ...task, status: "interrupted", unread: true, summary: "Не отправлено: очередь не сохраняется при закрытии приложения." };
        }
        return { ...task, status: "unconfirmed", unread: true };
      });
    }
    return state;
  } catch {
    return createEmptyWorkspaceState();
  }
}

function encodeWorkspaceState(state: WorkspaceState, desktopRunId?: string) {
  const stored: StoredWorkspaceState = { version: WORKSPACE_STATE_VERSION, desktopRunId, data: sanitizeWorkspaceState(state) };
  return JSON.stringify(stored);
}

export function saveWorkspaceState(
  state: WorkspaceState,
  storage?: UiStorage | null
) {
  if (storage === undefined) return openWorkspaceView().save(state);
  if (!storage) return false;
  try {
    storage.setItem(WORKSPACE_STATE_STORAGE_KEY, encodeWorkspaceState(state));
    return true;
  } catch {
    return false;
  }
}

// Only this window's edits should be applied to the latest shared snapshot.
// In particular, reading a task in A must not roll back its completion in B.
function mergeList<T extends object>(before: T[], next: T[], shared: T[], key: (entry: T) => string, prepend: boolean) {
  if (before === next) return shared;
  const old = new Map(before.map(entry => [key(entry), entry]));
  const local = new Map(next.map(entry => [key(entry), entry]));
  const result = shared.flatMap(entry => {
    const id = key(entry), previous = old.get(id), edited = local.get(id);
    if (!previous) return [entry];
    if (!edited) return [];
    if (previous === edited) return [entry];
    const merged = { ...entry };
    for (const field of new Set([...Object.keys(previous), ...Object.keys(edited)]) as Set<keyof T>) {
      if (previous[field] === edited[field]) continue;
      if (Object.hasOwn(edited, field)) merged[field] = edited[field];
      else delete merged[field];
    }
    return [merged];
  });
  const existing = new Set(shared.map(key));
  const added = next.filter(entry => !old.has(key(entry)) && !existing.has(key(entry)));
  return prepend ? [...added, ...result] : [...result, ...added];
}

function mergeWorkspaceEdits(before: WorkspaceState, next: WorkspaceState, shared: WorkspaceState): WorkspaceState {
  if (before === shared) return next;
  const drafts = { ...shared.drafts };
  if (before.drafts !== next.drafts) {
    for (const key of new Set([...Object.keys(before.drafts), ...Object.keys(next.drafts)])) {
      if (before.drafts[key] === next.drafts[key]) continue;
      if (Object.hasOwn(next.drafts, key)) drafts[key] = next.drafts[key];
      else delete drafts[key];
    }
  }
  return {
    drafts, activeChatKey: before.activeChatKey === next.activeChatKey ? shared.activeChatKey : next.activeChatKey,
    openTabs: mergeList(before.openTabs, next.openTabs, shared.openTabs, tab => workspaceChatKey(tab.profileId, tab.threadId), false),
    tasks: mergeList(before.tasks, next.tasks, shared.tasks, task => task.id, true)
  };
}

// One writer per renderer, not one copy of the workspace per window. On the
// uncontended desktop path a save takes one IPC with no reread or merge.
export function openWorkspaceView() {
  const key = WORKSPACE_STATE_STORAGE_KEY, storage = browserStorage();
  const native = typeof window !== "undefined" ? window.codexRemote?.uiState : undefined;
  let raw: string | null = null, revision = -1, desktopRunId: string | undefined;
  try {
    let first = native?.read(key);
    if (!first?.known) {
      raw = storage?.getItem(key) ?? null;
      if (native && raw !== null) first = native.read(key); // after legacy migration
    }
    if (first?.ok) { revision = first.revision; raw = first.value ?? null; desktopRunId = first.desktopRunId; }
  } catch { /* start empty if storage is unavailable */ }
  const initial = decodeWorkspaceState(raw, desktopRunId);
  if (native) raw = null; // desktop compares revisions, not whole strings
  let baseline = initial, shared = initial;
  function refresh() {
    if (native) {
      const current = native.read(key, revision);
      if (!current.ok || current.unchanged) return false;
      revision = current.revision;
      raw = current.value ?? null;
    } else {
      const value = storage?.getItem(key) ?? null;
      if (value === raw) return false;
      raw = value;
    }
    shared = decodeWorkspaceState(raw, desktopRunId);
    return true;
  }
  return {
    initial,
    draft(current: WorkspaceState, chatKey: string) {
      if (current.drafts[chatKey] !== baseline.drafts[chatKey]) return current.drafts[chatKey]?.text ?? "";
      try { refresh(); } catch { /* use the last known shared state */ }
      return shared.drafts[chatKey]?.text ?? "";
    },
    save(next: WorkspaceState) {
      if (next === baseline) return true;
      if (!storage) return false;
      try {
        if (!native) refresh();
        do {
          const merged = mergeWorkspaceEdits(baseline, next, shared), encoded = encodeWorkspaceState(merged, desktopRunId);
          if (native) {
            const committed = native.commitWorkspace(revision, encoded);
            if (committed === null) continue;
            revision = committed;
          } else storage.setItem(key, encoded);
          raw = native ? null : encoded;
          shared = merged;
          baseline = next;
          return true;
        } while (refresh()); // retry only if another window actually committed
      } catch { /* best effort, as for browser storage */ }
      return false;
    }
  };
}

export function updateWorkspaceState(
  updater: (current: WorkspaceState) => WorkspaceState,
  storage?: UiStorage | null
): WorkspaceStateUpdateResult {
  if (storage === undefined) {
    const view = openWorkspaceView();
    const state = sanitizeWorkspaceState(updater(view.initial));
    return { state, persisted: view.save(state) };
  }
  const state = sanitizeWorkspaceState(updater(loadWorkspaceState(storage)));
  return { state, persisted: saveWorkspaceState(state, storage) };
}

export function clearWorkspaceState(storage: UiStorage | null = browserStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(WORKSPACE_STATE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
