import {
  Activity,
  Archive,
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Brain,
  ChevronDown,
  ChevronRight,
  Check,
  Circle,
  CircleAlert,
  CircleStop,
  Command,
  Download,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  Gauge,
  GitBranch,
  History,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  MessageSquare,
  Monitor,
  Moon,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Pencil,
  Plus,
  Pin,
  Power,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Trash2,
  Upload,
  X,
  Zap
} from "lucide-react";
import { createRef, CSSProperties, FormEvent, MouseEvent, PointerEvent as ReactPointerEvent, PureComponent, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { TaskCenter } from "./TaskCenter";
import { ProjectWorkbench } from "./ProjectWorkbench";
import { dedupeThreadItems } from "./messageHistory";
import { matchesCommandKey } from "./keyboardShortcut";
import { threadDateGroup, useLocalCalendarDay } from "./threadCalendar";
import { uiStorage, type DesktopUiState } from "./uiStorage";
import { MessageContent } from "./messageMarkdown";
import { ElapsedTime } from "./ElapsedTime";
import { bubbleInk, readableAccent } from "./themeColors";
import { useDialogFocus } from "./useDialogFocus";
import { useProjectCommands } from "./useProjectCommands";
import { useProjectInspection } from "./useProjectInspection";
import { usePreferences } from "./usePreferences";
import { useProfileModels } from "./useProfileModels";
import { HistoryLimitField } from "./HistoryLimitField";
import { useProfileTransfer } from "./useProfileTransfer";
import { FileMentionPicker } from "./FileMentionPicker";
import { FileRowLabel } from "./FileRowLabel";
import { FeedbackCopyButton, FileCopyActions, ReportCopyButton } from "./CopyActions";
import { useApprovalGestures } from "./useApprovalGestures";
import { McpElicitationPanel } from "./McpElicitationPanel";
import { mcpElicitationMethod, parseMcpElicitation, type McpElicitationContent } from "./mcpElicitation";
import { useTerminalInput } from "./useTerminalInput";
import { TerminalOutputFilter } from "./terminalOutputFilter";
import { useThreadOrders } from "./useThreadOrders";
import { DraftFileReads } from "./draftFileReads";
import { useSkillCatalog } from "./useSkillCatalog";
import { useComposerMention } from "./useComposerMention";
import { useDraftSelection } from "./useDraftSelection";
import { useChatCompaction } from "./useChatCompaction";
import { attachmentLabel, attachmentsToInput, buildAttachmentFromFile, hasFileMention, type ComposerAttachment } from "./composerAttachments";
import { ComposerAttachmentChip } from "./ComposerAttachmentChip";
import { ChangedFileButton } from "./ChangedFileButton";
import { useThreadPins } from "./useThreadPins";
import { useThreadHiding } from "./useThreadHiding";
import { HiddenChatsDialog } from "./HiddenChatsDialog";
import { useThreadDeletions } from "./useThreadDeletions";
import { useTurnSteering } from "./useTurnSteering";
import { fileMatchPreview } from "./fileMatchPreview";
import { ContextMenu, focusByArrow, menuAnchor } from "./ContextMenu";
import { DialogBackdrop } from "./DialogBackdrop";
import { DeleteProfileDialog } from "./DeleteProfileDialog";
import {
  effectiveReasoningLevel,
  fallbackCodexModels,
  modelForSelection,
  modelPickerOptions,
  modelSupportsReasoning,
  reasoningEffortForPreference,
  serviceTierForSpeed
} from "./modelCatalog";
import ambientDark from "./assets/ambient-dark.webp";
import ambientLight from "./assets/ambient-light.webp";
import {
  openWorkspaceView,
  workspaceChatKey,
  type WorkspaceChatTab,
  type WorkspaceState,
  type WorkspaceTaskRecord
} from "./workspaceState";

import type {
  AccountRateLimits,
  AppPreferences,
  AppUpdateStatus,
  ChatMessage,
  CodexCliStatus,
  ContentSearchMatch,
  CodexModel,
  CodexProfile,
  CodexThread,
  DirectoryListing,
  FileSearchResult,
  FileSummary,
  McpServerStatusEntry,
  McpServerStatusResult,
  McpStatus,
  ProjectCommandResult,
  ProjectDiff,
  ProjectFileContent,
  ProjectFileListing,
  ProjectHealth,
  ReviewTarget,
  SecretStoreStatus,
  ServerMessage,
  SkillMetadata,
  ThreadMetadata,
  ThreadMetadataSnapshot,
  ThreadItem,
  TurnModelOptions,
  UserInput
} from "./types";
import { endpointKey } from "../server/sshEndpoint";
import { shellQuotePath } from "../server/shellQuote";
import { MAX_QUICK_COMMANDS, uniqueQuickCommands } from "../server/quickCommands";
import type { OrderChange, OrderSection } from "../server/threadOrder";
import { ThreadReorderList } from "./ThreadReorderList";
import { formatDiffLines, formatDiffStatus } from "./diffDisplay";
import {
  completionDecisionForActiveTask,
  isTurnEventForActiveTask,
  mergeTurnIdentity,
  parseTurnEvent,
  type ActiveTurnIdentity,
  type TerminalTurnStatus
} from "./taskProtocol";

declare global {
  interface Window {
    codexRemote?: {
      uiState?: DesktopUiState;
      openWorkspace(profileId: string): Promise<boolean>;
      setTheme?(theme: "light" | "dark" | "system"): Promise<boolean>;
    };
  }
}

type ConnectionState = "idle" | "connecting" | "connected";
type ProfileDraft = Omit<CodexProfile, "id" | "createdAt" | "updatedAt"> & {
  password?: string;
};
type ProfileSshError = { field: "sshTarget" | "port"; message: string };
type StoredUiState = {
  selectedProfileId?: string;
  activeThreadId?: string; // pre-1.11.106, without a reliable owner
  lastThreadByProfile?: Record<string, string>;
  search?: string;
};
type StoredActiveTask = {
  profileId: string;
  threadId?: string;
  title: string;
  startedAt: number;
};
type CommandAction = {
  id: string;
  label: string;
  detail: string;
  icon: ReactNode;
  disabled?: boolean;
  run: () => void;
};
type TaskTemplate = {
  id: string;
  title: string;
  prompt: string;
  icon: ReactNode;
};
type TaskTokenStats = {
  input?: number;
  output?: number;
  total?: number;
};
type TaskCommandSummary = {
  command: string;
  exitCode?: number | null;
  preview?: string;
};
const turnOutcomeLabels: Record<TerminalTurnStatus, string> = {
  completed: "Задача завершена",
  failed: "Задача завершилась с ошибкой",
  interrupted: "Задача остановлена"
};
const turnOutcomeIcons = { completed: Check, failed: CircleAlert, interrupted: CircleStop };

function TaskStatusHeading({ activity, outcome, announce = false }: {
  activity: string; outcome?: TerminalTurnStatus; announce?: boolean;
}) {
  const Icon = outcome ? turnOutcomeIcons[outcome] : Loader2;
  const title = !outcome ? "Codex работает" : outcome === "completed" ? "Codex закончил" : turnOutcomeLabels[outcome];
  return (
    <div className="task-status-main" data-outcome={outcome} aria-live={announce ? "polite" : undefined}>
      <Icon size={15} className={outcome ? undefined : "spin"} aria-hidden="true" />
      <span>{title}</span>
      {!outcome && <small>{activity}</small>}
    </div>
  );
}

type TaskSummary = {
  id: string;
  profileId: string;
  threadId?: string;
  title: string;
  status: TerminalTurnStatus;
  errorMessage?: string;
  elapsedMs: number;
  tokens: TaskTokenStats | null;
  files: FileSummary[];
  commands: TaskCommandSummary[];
  tests: TaskCommandSummary[];
  completedAt: number;
};
type QueuedTask = {
  id: string;
  chatKey: string;
  workspaceTaskId: string;
  settings: TurnModelOptions;
  text: string;
  createdAt: number;
  input?: UserInput[];
  attachments?: ComposerAttachment[];
};
const maxComposerAttachments = 10;
type ApprovalRequest = {
  requestId: number | string;
  method: string;
  params: any;
  source: { projectPath?: string; threadId?: string; chat?: string; task?: string; taskId?: string; turnId?: string };
};
type TerminalSessionState = {
  id: string;
  profileId: string;
  output: string;
  discarded: number;
  running: boolean;
  error?: string;
};
type FilePanelState = {
  open: boolean;
  loading: boolean;
  mode?: "files" | "content";
  search?: string;
  searchLoading?: boolean;
  searchResults?: FileSearchResult[];
  contentQuery?: string;
  contentRevision: number;
  contentLoading?: boolean;
  contentResults?: ContentSearchMatch[];
  selectedMatch?: { match: ContentSearchMatch; queryRevision: number };
  listing?: ProjectFileListing;
  file?: ProjectFileContent;
  error?: string;
};

function reviseFileContentQuery(state: FilePanelState, query: string, revision: number): FilePanelState {
  // Keep the open file and its scroll position, but release loading for a
  // pending read selected from the result set that is being replaced.
  const pendingMatchRead = state.loading && !state.file && state.selectedMatch;
  return {
    ...state, contentQuery: query, contentRevision: revision, contentResults: undefined, contentLoading: false, error: undefined,
    ...(pendingMatchRead ? { loading: false, selectedMatch: undefined } : {})
  };
}

type TemplatesPanelState = {
  open: boolean;
};
type TimelinePanelState = {
  open: boolean;
};
type AppUpdatePanelState = {
  loading: boolean;
  result?: AppUpdateStatus;
  error?: string;
};
type SecretStatusState = { phase: "idle" | "loading" | "failed" }
  | { phase: "ready"; result: SecretStoreStatus };
const secretStatusChecking = "Проверяю хранилище паролей…";
const secretStatusCheckFailed = "Не удалось проверить хранилище паролей.";
type ForkSource = { id: string; title: string };
type ForkNotice = { phase: "pending"; source: ForkSource }
  | { phase: "failed"; source: ForkSource; reason: string }
  | { phase: "created"; source: ForkSource; copy: CodexThread };
type McpRuntimeStatus = { phase: "idle" | "loading" | "failed" }
  | { phase: "ready"; result: McpServerStatusResult };

const platformClassName =
  typeof navigator !== "undefined" && /Win/i.test(navigator.platform)
    ? "platform-win"
    : typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
      ? "platform-mac"
      : "platform-linux";

const uiStateStorageKey = "codex-remote-ui-state";
const activeTaskStorageKey = "codex-remote-active-task";
const recentProjectPathsStorageKey = "codex-remote-recent-project-paths";
const sidebarCollapsedStorageKey = "codex-remote-sidebar-collapsed";

const defaultUpdateCommand =
  "(set -o pipefail; curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh) || true; if ! codex --version >/dev/null 2>&1; then CODEX_VERSION=\"$(npm view @openai/codex version)\"; CODEX_OS=\"$(uname -s | tr '[:upper:]' '[:lower:]')\"; CODEX_ARCH=\"$(uname -m)\"; case \"$CODEX_ARCH\" in x86_64|amd64) CODEX_ARCH=x64 ;; aarch64|arm64) CODEX_ARCH=arm64 ;; *) echo \"Unsupported Codex architecture: $CODEX_ARCH\" >&2; exit 1 ;; esac; CODEX_PLATFORM=\"${CODEX_OS}-${CODEX_ARCH}\"; npm install -g \"@openai/codex@${CODEX_VERSION}\" \"@openai/codex-${CODEX_PLATFORM}@npm:@openai/codex@${CODEX_VERSION}-${CODEX_PLATFORM}\" --include=optional; fi; codex --version";

const defaultPreferences: AppPreferences = {
  theme: "system",
  accentColor: "",
  connectionColor: "",
  userMessageColor: "",
  interfaceStyle: "native",
  reasoningLevel: "very-high",
  responseSpeed: "standard",
  animations: true,
  compactMode: false,
  autoCheckUpdates: true,
  autoCheckAppUpdates: true,
  autoRefreshHistory: true,
  enterToSend: true,
  notifyOnCompletion: true,
  showDiagnostics: false,
  showTaskTimer: true,
  showTokenUsage: false,
  appUpdateChannel: "stable",
  historyLimit: 80,
  defaultUpdateCommand
};

const emptyDraft: ProfileDraft = {
  name: "",
  mode: "ssh",
  sshTarget: "",
  projectPath: "",
  codexBin: "codex",
  updateCommand: "",
  quickCommands: [],
  approvalPolicy: "never",
  sandboxMode: "danger-full-access"
};

function profileSshValidation(draft: ProfileDraft): ProfileSshError | null {
  if (draft.mode !== "ssh") return null;
  const target = draft.sshTarget.trim();
  if (!target) return { field: "sshTarget", message: "Укажите адрес сервера, например user@host." };
  if (/[\r\n\t ]/.test(target)) return { field: "sshTarget", message: "Укажите один адрес сервера без пробелов." };
  if (draft.port !== undefined && (!Number.isInteger(draft.port) || draft.port < 1 || draft.port > 65535)) {
    return { field: "port", message: "Укажите порт: целое число от 1 до 65535." };
  }
  return null;
}

const reasoningOptions: Array<{
  value: AppPreferences["reasoningLevel"];
  label: string;
  shortLabel: string;
}> = [
  { value: "low", label: "Низкий", shortLabel: "низкий" },
  { value: "medium", label: "Средний", shortLabel: "средний" },
  { value: "high", label: "Высокий", shortLabel: "высокий" },
  { value: "very-high", label: "Очень высокий", shortLabel: "очень высокий" },
  { value: "max", label: "Максимальный", shortLabel: "максимальный" },
  { value: "ultra", label: "Ультра", shortLabel: "ультра" }
];

const speedOptions: Array<{
  value: AppPreferences["responseSpeed"];
  label: string;
  description: string;
}> = [
  { value: "standard", label: "Стандартно", description: "Обычная скорость" },
  { value: "fast", label: "Быстро", description: "Быстрее, расход выше" }
];

const taskTemplates: TaskTemplate[] = [
  {
    id: "check-project",
    title: "Проверить проект",
    icon: <Check size={15} />,
    prompt: "Проверь проект: git status, зависимости, доступные проверки, тесты/линт/сборку. Дай короткий итог с рисками и следующими действиями."
  },
  {
    id: "fix-prod",
    title: "Починить прод",
    icon: <ShieldAlert size={15} />,
    prompt: "Изучи текущую проблему в проде по логам и коду, найди root cause, исправь минимально, проверь тестами/командами и дай итог."
  },
  {
    id: "release",
    title: "Сделать релиз",
    icon: <Upload size={15} />,
    prompt: "Подготовь релиз: проверь статус, тесты, сборку, changelog/README при необходимости, commit/tag/push только если все проверки прошли."
  },
  {
    id: "review-diff",
    title: "Review diff",
    icon: <FileText size={15} />,
    prompt: "Сделай code review текущих изменений. Найди баги, регрессии, риски и недостающие проверки. Сначала findings, потом краткий итог."
  },
  {
    id: "improve-ui",
    title: "Улучшить UI",
    icon: <SlidersHorizontal size={15} />,
    prompt: "Проверь интерфейс приложения как продуктовый дизайнер и frontend engineer. Исправь очевидные UX/UI проблемы, проверь desktop/mobile и дай итог."
  }
];

const compactNumber = new Intl.NumberFormat("ru", {
  maximumFractionDigits: 1,
  notation: "compact"
});

function readStoredUiState(): StoredUiState {
  if (typeof window === "undefined") return {};
  try {
    const raw = uiStorage().getItem(uiStateStorageKey);
    return raw ? JSON.parse(raw) as StoredUiState : {};
  } catch {
    return {};
  }
}

function writeStoredUiState(patch: StoredUiState, current = readStoredUiState()) {
  if (typeof window === "undefined") return;
  uiStorage().setItem(
    uiStateStorageKey,
    JSON.stringify({ ...current, ...patch })
  );
}

function rememberProjectThread(profileId: string, threadId: string | null, onlyIf?: string) {
  if (!profileId) return;
  const saved = readStoredUiState();
  const previous = saved.lastThreadByProfile?.[profileId];
  if ((onlyIf && onlyIf !== previous) || (previous ?? null) === threadId) return;
  const next = { ...saved.lastThreadByProfile };
  if (threadId) next[profileId] = threadId;
  else delete next[profileId];
  writeStoredUiState({ lastThreadByProfile: next }, saved);
}

function readStoredActiveTask(): StoredActiveTask | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = uiStorage().getItem(activeTaskStorageKey);
    return raw ? JSON.parse(raw) as StoredActiveTask : null;
  } catch {
    return null;
  }
}

function writeStoredActiveTask(task: StoredActiveTask | null) {
  if (typeof window === "undefined") return;
  if (!task) {
    uiStorage().removeItem(activeTaskStorageKey);
    return;
  }
  uiStorage().setItem(activeTaskStorageKey, JSON.stringify(task));
}

function readRecentProjectPaths(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = uiStorage().getItem(recentProjectPathsStorageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string").slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function writeRecentProjectPath(pathValue: string) {
  if (typeof window === "undefined") return;
  const clean = pathValue.trim();
  if (!clean) return;
  const next = [clean, ...readRecentProjectPaths().filter((item) => item !== clean)].slice(0, 8);
  uiStorage().setItem(recentProjectPathsStorageKey, JSON.stringify(next));
}

const settingsTabs = [
  { id: "appearance", label: "Внешний вид" },
  { id: "behavior", label: "Поведение" },
  { id: "codex", label: "Codex" },
  { id: "app", label: "Приложение" },
  { id: "server", label: "Сервер" },
  { id: "about", label: "О приложении" }
] as const;

type SettingsTabId = (typeof settingsTabs)[number]["id"];

const sidebarWidthStorageKey = "codex-remote-sidebar-width";
const sidebarCollapsedWidth = 58;
const sidebarMinWidth = 240;
const sidebarMaxWidth = 340;
const sidebarDefaultWidth = 282;
const sidebarCollapseThreshold = 150;
const sidebarReducedMotionQuery = "(prefers-reduced-motion: reduce)";

function readStoredSidebarWidth() {
  if (typeof window === "undefined") return null;
  const raw = Number(uiStorage().getItem(sidebarWidthStorageKey));
  return Number.isFinite(raw) && raw >= sidebarMinWidth && raw <= sidebarMaxWidth
    ? raw
    : null;
}

// Soft boundary: the further past the edge, the less the panel follows.
function rubberband(overshoot: number, dimension = 320, constant = 0.55) {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

// Project where a flick would land (exponential decay, as in scroll physics).
function projectMomentum(velocityPxPerSecond: number, decelerationRate = 0.998) {
  return ((velocityPxPerSecond / 1000) * decelerationRate) / (1 - decelerationRate);
}

function readSidebarCollapsed() {
  if (typeof window === "undefined") return false;
  return uiStorage().getItem(sidebarCollapsedStorageKey) === "1";
}

const dateFormatter = new Intl.DateTimeFormat("ru", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
const formatDate = (seconds: number) => dateFormatter.format(seconds * 1000);
const logFormatter = new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    return `${hours}ч ${String(restMinutes).padStart(2, "0")}м`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// Compact "3м 2с" / "8с" wording for the ChatGPT-style "processing took..."
// label above the answer — distinct from formatDuration's colon timer.
function formatProcessingDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes === 0 ? `${seconds}с` : `${minutes}м ${seconds}с`;
}

function formatTokens(stats: TaskTokenStats | null) {
  if (!stats) return "токены: --";
  const total = stats.total ?? ((stats.input ?? 0) + (stats.output ?? 0));
  if (!total) return "токены: --";
  return `токены: ${compactNumber.format(total)}`;
}

function formatRateLimitWindow(minutes: number) {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const remainder = minutes % 60;
  return [days && `${days} дн.`, hours && `${hours} ч`, remainder && `${remainder} мин`]
    .filter(Boolean).join(" ") || "0 мин";
}

function mcpAuthLabel(status: McpServerStatusEntry["authStatus"]) {
  switch (status) {
    case "oAuth":
      return "OAuth";
    case "bearerToken":
      return "Токен";
    case "notLoggedIn":
      return "Не авторизован";
    default:
      return "Без авторизации";
  }
}

function formatBytes(value?: number) {
  if (!value) return "--";
  if (value < 1024) return `${value} Б`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} КБ`;
  return `${(value / 1024 / 1024).toFixed(1)} МБ`;
}

const ANSI_STYLE_CODES: Record<number, string> = {
  1: "ansi-bold",
  2: "ansi-dim",
  3: "ansi-italic",
  4: "ansi-underline"
};
const ANSI_STYLE_RESETS: Record<number, readonly string[]> = {
  22: [ANSI_STYLE_CODES[1], ANSI_STYLE_CODES[2]],
  23: [ANSI_STYLE_CODES[3]],
  24: [ANSI_STYLE_CODES[4]]
};

function clearAnsiForeground(current: Set<string>) {
  for (const name of current) if (name.startsWith("ansi-fg-")) current.delete(name);
}

function applyTerminalSgr(parameters: string, current: Set<string>) {
  const params = parameters.split(";");
  for (let index = 0; index < params.length; index += 1) {
    const parameter = params[index];
    const colon = parameter.indexOf(":");
    const code = Number(colon < 0 ? parameter : parameter.slice(0, colon));
    if (code === 38 || code === 48 || code === 58) {
      // Extended colors aren't rendered. Consume the whole color operand so
      // a palette index or an RGB value cannot act as another SGR command.
      if (colon < 0) {
        const mode = Number(params[index + 1]);
        const extra = mode === 5 ? 2 : mode === 2 ? 4 : 0;
        if (!extra || index + extra >= params.length) break;
        index += extra;
      }
      if (code === 38) clearAnsiForeground(current);
      continue;
    }
    if (colon >= 0) continue;
    if (code === 0) {
      current.clear();
    } else if (ANSI_STYLE_CODES[code]) {
      current.add(ANSI_STYLE_CODES[code]);
    } else if (ANSI_STYLE_RESETS[code]) {
      for (const name of ANSI_STYLE_RESETS[code]) current.delete(name);
    } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
      clearAnsiForeground(current);
      current.add(`ansi-fg-${code}`);
    } else if (code === 39) {
      clearAnsiForeground(current);
    }
  }
}

// Renders the sanitized buffer as spans. A bare \r inside a line emulates the
// carriage-return overwrite progress bars rely on: only the text after the
// last \r survives, matching what a real terminal would end up displaying.
function renderTerminalOutput(buffer: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const style = new Set<string>();
  const lines = buffer.split("\n");
  lines.forEach((rawLine, lineIndex) => {
    // PTY lines end in \r\n: the trailing \r is a line ending, not an
    // overwrite, so drop it BEFORE emulating carriage-return overwrites.
    const withoutLineEnding = rawLine.replace(/\r+$/, "");
    const line = withoutLineEnding.includes("\r")
      ? withoutLineEnding.slice(withoutLineEnding.lastIndexOf("\r") + 1)
      : withoutLineEnding;
    const parts = line.split(/(\x1b\[[0-9;:]*m)/);
    for (const part of parts) {
      const sgr = part.match(/^\x1b\[([0-9;:]*)m$/);
      if (sgr) {
        applyTerminalSgr(sgr[1], style);
        continue;
      }
      if (!part) continue;
      const className = style.size ? [...style].join(" ") : undefined;
      nodes.push(
        className
          ? <span key={nodes.length} className={className}>{part}</span>
          : part
      );
    }
    if (lineIndex < lines.length - 1) nodes.push("\n");
  });
  return nodes;
}

type TerminalViewportPosition = {
  sessionId: string;
  discarded: number;
  top: number;
  atTail: boolean;
};
type TerminalOutputProps = {
  text: string;
  sessionId?: string;
  discarded: number;
  position: { current: TerminalViewportPosition | null };
};
class TerminalOutput extends PureComponent<TerminalOutputProps, object, boolean> {
  private readonly viewport = createRef<HTMLPreElement>();

  private atTail(el: HTMLPreElement) {
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
  }

  // Measure before React inserts the new lines: after insertion even a reader
  // who was at the tail can appear to be a whole page behind it.
  getSnapshotBeforeUpdate() {
    const el = this.viewport.current;
    return !!el && this.atTail(el);
  }

  componentDidMount() {
    const el = this.viewport.current;
    if (!el) return;
    const { sessionId, discarded, position } = this.props;
    const saved = position.current;
    if (!saved || saved.sessionId !== sessionId || saved.atTail) el.scrollTop = el.scrollHeight;
    // Dropping the prefix invalidates the old pixel offset. Show the start of
    // what remains instead of applying an offset into unrelated output.
    else el.scrollTop = saved.discarded === discarded ? saved.top : 0;
  }
  componentDidUpdate(_prevProps: TerminalOutputProps, _prevState: object, wasAtTail: boolean) {
    const el = this.viewport.current;
    if (el && wasAtTail) el.scrollTop = el.scrollHeight;
  }
  componentWillUnmount() {
    const el = this.viewport.current;
    const { sessionId, discarded, position } = this.props;
    if (el && sessionId) position.current = { sessionId, discarded, top: el.scrollTop, atTail: this.atTail(el) };
  }
  render() {
    return <pre className="terminal-output" ref={this.viewport} tabIndex={0} role="region" aria-label="Вывод терминала">
      {renderTerminalOutput(this.props.text)}
    </pre>;
  }
}

// The query is literal even when it contains regex punctuation.
function highlightQueryIn(text: string, query: string, keyPrefix: string): ReactNode[] {
  const clean = query.trim();
  if (!clean) return [text];
  const lower = text.toLowerCase();
  const needle = clean.toLowerCase();
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let hit = lower.indexOf(needle);
  while (hit !== -1) {
    if (hit > cursor) nodes.push(text.slice(cursor, hit));
    nodes.push(
      <mark key={`${keyPrefix}-${hit}`} className="content-match-hit">
        {text.slice(hit, hit + needle.length)}
      </mark>
    );
    cursor = hit + needle.length;
    hit = lower.indexOf(needle, cursor);
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function pathBreadcrumbs(pathValue: string) {
  const clean = pathValue && pathValue !== "." ? pathValue.replace(/^\.\/+/, "").replace(/\/+$/, "") : "";
  const parts = clean ? clean.split("/").filter(Boolean) : [];
  return [
    { label: "корень", path: "." },
    ...parts.map((part, index) => ({
      label: part,
      path: parts.slice(0, index + 1).join("/")
    }))
  ];
}

function diagnosticStatusLabel(status: "ok" | "warn" | "fail" | "info") {
  if (status === "ok") return "OK";
  if (status === "warn") return "Внимание";
  if (status === "fail") return "Ошибка";
  return "Инфо";
}

function mergeTokenStats(
  current: TaskTokenStats | null,
  next: TaskTokenStats | null
): TaskTokenStats | null {
  if (!next) return current;
  return {
    input: next.input ?? current?.input,
    output: next.output ?? current?.output,
    total: next.total ?? current?.total
  };
}

function numberFromUnknown(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function extractTokenStats(value: unknown, depth = 0): TaskTokenStats | null {
  if (!value || typeof value !== "object" || depth > 5) return null;
  const record = value as Record<string, unknown>;
  const direct: TaskTokenStats = {
    input:
      numberFromUnknown(record.input_tokens) ??
      numberFromUnknown(record.inputTokens) ??
      numberFromUnknown(record.prompt_tokens) ??
      numberFromUnknown(record.promptTokens),
    output:
      numberFromUnknown(record.output_tokens) ??
      numberFromUnknown(record.outputTokens) ??
      numberFromUnknown(record.completion_tokens) ??
      numberFromUnknown(record.completionTokens),
    total:
      numberFromUnknown(record.total_tokens) ??
      numberFromUnknown(record.totalTokens) ??
      numberFromUnknown(record.tokens)
  };

  if (direct.input || direct.output || direct.total) {
    return direct;
  }

  for (const child of Object.values(record)) {
    const nested = extractTokenStats(child, depth + 1);
    if (nested) return nested;
  }

  return null;
}

const planMessageTitle = "План";

function activityLabelForMessage(message?: ChatMessage) {
  if (!message) return "Готовлю задачу";
  if (message.role === "tool") {
    return message.title?.startsWith("Изменения") ? "Обновляю файлы" : "Выполняю команду";
  }
  if (message.title === planMessageTitle) return "Планирую шаги";
  if (message.role === "assistant") return "Пишу ответ";
  return "Работаю";
}

const titleOf = (thread?: CodexThread | null) =>
  thread?.name || thread?.preview || "Новый чат";

const serverNameOf = (profile: CodexProfile) =>
  profile.mode === "local" ? "Этот компьютер" : profile.sshTarget;

const serverLabelOf = (profile?: CodexProfile | null) => {
  if (!profile) return "Нет проекта";
  return profile.mode === "ssh" && profile.port
    ? `${serverNameOf(profile)} · порт ${profile.port}`
    : serverNameOf(profile);
};

const basenameOf = (value: string) => {
  const clean = value.replace(/\/+$/, "");
  return clean.split("/").filter(Boolean).pop() || clean || value;
};

const projectTitleOf = (profile?: CodexProfile | null) => {
  if (!profile) return "Проект не выбран";
  return profile.name && profile.name !== serverNameOf(profile)
    ? profile.name
    : basenameOf(profile.projectPath);
};

function projectPathHints(profiles: CodexProfile[]) {
  const byTitle = new Map<string, CodexProfile[]>();
  for (const profile of profiles) {
    const title = projectTitleOf(profile);
    const siblings = byTitle.get(title);
    if (siblings) siblings.push(profile);
    else byTitle.set(title, [profile]);
  }
  const hints = new Map<string, string>();
  for (const siblings of byTitle.values()) {
    if (siblings.length < 2) continue;
    const paths = siblings.map(({ id, projectPath }) => {
      const windows = /^[a-z]:\\|^\\\\/i.test(projectPath);
      const parts = (windows ? projectPath.split(/[\\/]+/) : projectPath.split("/")).filter(Boolean);
      return { id, parts, separator: windows ? "\\" : "/" };
    });
    const first = paths[0].parts;
    const shortest = paths.reduce((size, path) => Math.min(size, path.parts.length), first.length);
    let prefix = 0, suffix = 0;
    while (prefix < shortest && paths.every(path => path.parts[prefix] === first[prefix])) prefix++;
    while (suffix < shortest - prefix && paths.every(path => path.parts.at(-1 - suffix) === first.at(-1 - suffix))) suffix++;

    for (const { id, parts, separator } of paths) {
      const distinct = parts.slice(prefix, parts.length - suffix);
      if (!distinct.length) continue;
      if (suffix > 1) distinct.push("…");
      if (suffix) distinct.push(parts[parts.length - 1]);
      hints.set(id, distinct.join(separator));
    }
  }
  return hints;
}

const statusText: Record<ConnectionState, string> = {
  idle: "Не подключено",
  connecting: "Подключение",
  connected: "Подключено"
};

const messageRoleLabel: Record<ChatMessage["role"], string> = {
  user: "Вы",
  assistant: "Codex",
  tool: "Терминал",
  system: "Система"
};

const messageAvatarLabel: Record<ChatMessage["role"], string> = {
  user: "Вы",
  assistant: "C",
  tool: "$",
  system: "i"
};

// Rendering lives in ./messageMarkdown (a Vite-asset-free module: App.tsx
// imports .webp files, which breaks plain-Node test imports of this file).

function itemToMessage(item: ThreadItem): ChatMessage | null {
  if (item.type === "userMessage") {
    const text = (item.content ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    return text.trim() ? { id: item.id, role: "user", text } : null;
  }

  if (item.type === "agentMessage") {
    return { id: item.id, role: "assistant", text: item.text || "" };
  }

  if (item.type === "plan") {
    return { id: item.id, role: "assistant", title: planMessageTitle, text: item.text || "" };
  }

  if (item.type === "commandExecution") {
    const output = item.aggregatedOutput?.trim();
    return {
      id: item.id,
      role: "tool",
      title: item.exitCode === null || item.exitCode === undefined ? "Команда" : `Команда · ${item.exitCode}`,
      text: [item.command ?? "", output].filter(Boolean).join("\n\n"),
      muted: !output
    };
  }

  if (item.type === "fileChange") {
    const changedFiles = fileSummariesFromItem(item);
    const text = changedFiles.map(file => [file.operation, file.path].filter(Boolean).join(" ")).join("\n");
    return { id: item.id, role: "tool", title: "Изменения файлов", text: text || "Файлы изменены", changedFiles };
  }

  return null;
}

function commandSummaryFromItem(item: ThreadItem): TaskCommandSummary | null {
  if (item.type !== "commandExecution" || !item.command) return null;
  const output = item.aggregatedOutput?.trim() || "";
  return {
    command: item.command,
    exitCode: item.exitCode,
    preview: previewText(output)
  };
}

function fileSummariesFromItem(item: ThreadItem): FileSummary[] {
  if (item.type !== "fileChange" || !Array.isArray(item.changes)) return [];
  return item.changes
    .map((change): FileSummary | null => {
      const filePath = change.path?.trim();
      if (!filePath) return null;
      return {
        key: filePath,
        label: basenameOf(filePath),
        path: filePath,
        operation: change.operation
      };
    })
    .filter((file): file is FileSummary => file !== null);
}

function isTestLikeCommand(command: string) {
  return /\b(test|lint|typecheck|build|pytest|unittest|vitest|jest|tsc)\b/i.test(command);
}

function mergeFiles(left: FileSummary[], right: FileSummary[]) {
  const files = new Map<string, FileSummary>();
  [...left, ...right].forEach((file) => {
    files.set(file.path, file);
  });
  return Array.from(files.values());
}

function defaultQuickCommands(profile?: CodexProfile | null) {
  const commands = ["git status --short"];
  if (profile?.quickCommands?.length) {
    commands.push(...profile.quickCommands);
  } else {
    commands.push("npm test", "npm run build");
  }
  return commands.filter((command, index, list) => list.indexOf(command) === index);
}

function packageScriptCommand(packageManager: string, script: string) {
  if (packageManager === "yarn") return `yarn ${script}`;
  if (packageManager === "pnpm") return `pnpm ${script}`;
  if (packageManager === "bun") return `bun run ${script}`;
  return `npm run ${script}`;
}

function attachmentSummary(attachments: ComposerAttachment[]) {
  if (attachments.length === 0) return "";
  return attachments.map(item => attachmentLabel(item, attachments)).join(", ");
}

function parseReviewTarget(argument: string): ReviewTarget {
  const clean = argument.trim();
  if (!clean || clean === "changes" || clean === "uncommitted") {
    return { type: "uncommittedChanges" };
  }
  const [kind, ...rest] = clean.split(/\s+/);
  const value = rest.join(" ").trim();
  if (kind === "base" && value) return { type: "baseBranch", branch: value };
  if (kind === "commit" && value) return { type: "commit", sha: value };
  return { type: "custom", instructions: clean };
}

function threadToMessages(thread: CodexThread | null): ChatMessage[] {
  if (!thread?.turns) return [];
  // Attribute per-turn duration to each item by object identity:
  // dedupeThreadItems filters but never clones, so references survive.
  const toMs = (value: number) => (value > 1e12 ? value : value * 1000);
  const durations = new Map<ThreadItem, number>();
  for (const turn of thread.turns) {
    if (typeof turn.startedAt !== "number" || typeof turn.completedAt !== "number") continue;
    const durationMs = toMs(turn.completedAt) - toMs(turn.startedAt);
    if (durationMs <= 0) continue;
    for (const item of turn.items) durations.set(item, durationMs);
  }
  return dedupeThreadItems(thread.turns)
    .map((item) => {
      const message = itemToMessage(item);
      if (!message) return null;
      const turnDurationMs = durations.get(item);
      return turnDurationMs ? { ...message, turnDurationMs } : message;
    })
    .filter((message): message is ChatMessage => Boolean(message));
}

function upsertMessage(
  messages: ChatMessage[],
  next: ChatMessage,
  append = false
) {
  const index = messages.findIndex((message) => message.id === next.id);
  if (index === -1) {
    if (next.role === "user") {
      let localDuplicateIndex = -1;
      for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
        const message = messages[messageIndex];
        if (
          message.role === "user" &&
          message.id.startsWith("local-") &&
          message.text === next.text
        ) {
          localDuplicateIndex = messageIndex;
          break;
        }
      }
      if (localDuplicateIndex !== -1) {
        const copy = [...messages];
        copy[localDuplicateIndex] = next;
        return copy;
      }
    }
    return [...messages, next];
  }
  const copy = [...messages];
  copy[index] = append
    ? { ...copy[index], text: `${copy[index].text}${next.text}` }
    : { ...copy[index], ...next };
  return copy;
}

type MetadataMap = Record<string, ThreadMetadata>;
const emptyMetadata: MetadataMap = {};

function hasThreadMetadata(metadata?: ThreadMetadata): metadata is ThreadMetadata {
  return Boolean(metadata?.pinned || metadata?.title || metadata?.hidden);
}

function displayTitleOf(thread: CodexThread | null | undefined, metadata?: ThreadMetadata) {
  return metadata?.title || titleOf(thread);
}

type MessageDisplayItem =
  | { type: "message"; message: ChatMessage }
  | { type: "steps"; id: string; messages: ChatMessage[] };
type TurnDisplay = {
  id: string;
  user?: ChatMessage;
  items: MessageDisplayItem[];
  files: FileSummary[];
};

function isWorkStep(message: ChatMessage) {
  return message.role === "tool" || message.title === planMessageTitle;
}

function buildStepGroupId(messages: ChatMessage[]) {
  // Appending a step must not remount the disclosure or forget that it is open.
  return `steps-${messages[0].id}`;
}

function collapseAssistantSegment(segment: ChatMessage[]): MessageDisplayItem[] {
  if (segment.length <= 1) {
    if (segment[0] && isWorkStep(segment[0])) {
      return [{ type: "steps", id: buildStepGroupId(segment), messages: segment }];
    }
    return segment.map((message): MessageDisplayItem => ({ type: "message", message }));
  }

  let finalAssistantIndex = -1;
  for (let index = segment.length - 1; index >= 0; index -= 1) {
    const message = segment[index];
    // A structured plan is a step even before the first answer text arrives.
    if (message.role === "assistant" && !isWorkStep(message) && message.text.trim()) {
      finalAssistantIndex = index;
      break;
    }
  }

  if (finalAssistantIndex === -1) {
    return [{ type: "steps", id: buildStepGroupId(segment), messages: segment }];
  }

  const beforeFinal = segment.slice(0, finalAssistantIndex);
  const finalMessage = segment[finalAssistantIndex];
  const afterFinal = segment.slice(finalAssistantIndex + 1);
  const items: MessageDisplayItem[] = [];

  if (beforeFinal.length > 0) {
    items.push({ type: "steps", id: buildStepGroupId(beforeFinal), messages: beforeFinal });
  }
  items.push({ type: "message", message: finalMessage });
  if (afterFinal.length > 0) {
    items.push({ type: "steps", id: buildStepGroupId(afterFinal), messages: afterFinal });
  }

  return items;
}

function buildMessageDisplay(messages: ChatMessage[]): MessageDisplayItem[] {
  const items: MessageDisplayItem[] = [];
  let assistantSegment: ChatMessage[] = [];

  const flushAssistantSegment = () => {
    if (assistantSegment.length > 0) {
      items.push(...collapseAssistantSegment(assistantSegment));
      assistantSegment = [];
    }
  };

  messages.forEach((message) => {
    if (message.role === "user") {
      flushAssistantSegment();
      items.push({ type: "message", message });
      return;
    }
    assistantSegment.push(message);
  });

  flushAssistantSegment();
  return items;
}

function normalizeFilePath(value: string) {
  return value
    .trim()
    .replace(/^file:\/\//, "")
    .replace(/#L\d+(?:-L\d+)?$/i, "")
    .replace(/(:\d+){1,2}$/, "");
}

function isLikelyFilePath(value: string) {
  if (!value || /^https?:\/\//i.test(value)) return false;
  return /[/\\]/.test(value) || /\.[a-z0-9]{1,8}$/i.test(value);
}

function extractFileReferences(messages: ChatMessage[]): FileSummary[] {
  const files = new Map<string, FileSummary>();

  const addFile = (path: string, label?: string, operation?: string) => {
    const normalizedPath = normalizeFilePath(path);
    if (!isLikelyFilePath(normalizedPath)) return;
    const key = normalizedPath;
    if (!files.has(key)) {
      files.set(key, {
        key,
        label: basenameOf(normalizedPath) || label?.trim() || normalizedPath,
        path: normalizedPath,
        operation
      });
    }
  };

  messages
    .filter((message) => message.role !== "user")
    .forEach((message) => {
      if (message.changedFiles) {
        // A printable summary is not a path format (spaces and optional operations).
        for (const file of message.changedFiles) files.set(file.path, file);
        return;
      }

      for (const match of message.text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
        addFile(match[2], match[1]);
      }
    });

  return Array.from(files.values()).slice(0, 8);
}

function buildTurnDisplay(messages: ChatMessage[]): TurnDisplay[] {
  const turns: Array<{ id: string; user?: ChatMessage; messages: ChatMessage[] }> = [];
  let current: { id: string; user?: ChatMessage; messages: ChatMessage[] } | null = null;

  messages.forEach((message) => {
    if (message.role === "user") {
      current = { id: `turn-${message.id}`, user: message, messages: [] };
      turns.push(current);
      return;
    }

    if (!current) {
      current = { id: `turn-orphan-${message.id}`, messages: [] };
      turns.push(current);
    }
    current.messages.push(message);
  });

  return turns.map((turn) => ({
    id: turn.id,
    user: turn.user,
    items: buildMessageDisplay(turn.messages),
    files: extractFileReferences(turn.messages)
  }));
}

function previewText(text: string) {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > 160 ? `${normalized.slice(0, 160)}...` : normalized;
}

function stepLabelOf(message: ChatMessage) {
  if (message.title?.startsWith("Команда")) return "Команда";
  if (message.title === "Изменения файлов") return "Файлы";
  return message.title || messageRoleLabel[message.role];
}

function stepPreviewOf(message: ChatMessage) {
  if (message.title?.startsWith("Команда")) {
    const [command, ...output] = message.text.split(/\n{2,}/);
    const outputPreview = previewText(output.join(" "));
    return outputPreview ? `${command} · ${outputPreview}` : command;
  }
  return previewText(message.text) || "Без текста";
}

function isThreadNotFoundError(value: string) {
  return /thread not found/i.test(value);
}

function friendlyErrorMessage(value: string) {
  if (/^thread\/resume timed out after \d+ms\.?$/i.test(value)) {
    return "Codex не успел возобновить чат.";
  }
  if (isThreadNotFoundError(value)) {
    return "Codex app-server не вернул этот чат. История могла переехать, быть архивирована или не попасть в текущую папку проекта.";
  }
  if (/Codex CLI не найден/i.test(value) || /^Установка Codex CLI повреждена/i.test(value)) {
    return value;
  }
  if (/Missing optional dependency @openai\/codex-/i.test(value)) {
    return "Отсутствует платформенный пакет Codex CLI. Нажмите «Восстановить Codex» и подключитесь снова.";
  }
  if (/Connect to a profile first/i.test(value)) {
    return "Сначала подключитесь к проекту.";
  }
  if (/codex app-server exited|app-server.*(?:exit|closed)|file:\/\/\/.*codex|node:internal|at async /i.test(value)) {
    return "Codex app-server завершился с ошибкой. Откройте диагностику, проверьте Codex CLI и повторите подключение.";
  }
  const firstLine = value.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || value;
  return firstLine.length > 240 ? `${firstLine.slice(0, 237)}...` : firstLine;
}

export default function App() {
  const [initialUiState] = useState(readStoredUiState);
  const requestedProfileIdRef = useRef(new URLSearchParams(window.location.search).get("profile") || "");
  const { profiles, setProfiles, choose: chooseProfileModel, errors: modelErrors, dismiss: dismissModelError } = useProfileModels();
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [focusedProjectId, setFocusedProjectId] = useState("");
  const modelError = modelErrors[selectedProfileId];
  const [connection, setConnection] = useState<ConnectionState>("idle");
  const [codexStatus, setCodexStatus] = useState("");
  const [availableModels, setAvailableModels] = useState<CodexModel[]>(fallbackCodexModels);
  const [threads, setThreads] = useState<CodexThread[]>([]);
  const [activeThread, setActiveThread] = useState<CodexThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState(initialUiState.search || "");
  const [isProfileOpen, setProfileOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<CodexProfile | null>(null);
  const [draft, setDraft] = useState<ProfileDraft>(emptyDraft);
  const codexCommandInput = useRef<HTMLInputElement>(null);
  const focusCodexCommandOnOpen = useRef(false);
  const quickCommandsInput = useRef<HTMLTextAreaElement>(null);
  const quickCommandCount = useMemo(() => uniqueQuickCommands(draft.quickCommands ?? []).length, [draft.quickCommands]);
  const tooManyQuickCommands = quickCommandCount > MAX_QUICK_COMMANDS;
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState("");
  const [profileSshError, setProfileSshError] = useState<ProfileSshError | null>(null);
  const sshTargetInput = useRef<HTMLInputElement>(null);
  const sshPortInput = useRef<HTMLInputElement>(null);
  const sshTargetError = profileSshError?.field === "sshTarget" ? profileSshError.message : undefined;
  const sshPortError = profileSshError?.field === "port" ? profileSshError.message : undefined;
  const [profileHasLaterEdits, setProfileHasLaterEdits] = useState(false);
  const profileDraftRevision = useRef(0);
  const profileFooterRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (profileSaveError) profileFooterRef.current?.scrollIntoView({ block: "nearest" });
  }, [profileSaveError]);
  useLayoutEffect(() => {
    if (!isProfileOpen || !focusCodexCommandOnOpen.current) return;
    focusCodexCommandOnOpen.current = false;
    const field = codexCommandInput.current;
    const details = field?.closest("details");
    if (details) details.open = true;
    field?.focus();
  }, [isProfileOpen]);
  useLayoutEffect(() => {
    if (!profileSshError) return;
    const input = (profileSshError.field === "sshTarget" ? sshTargetInput : sshPortInput).current;
    const details = input?.closest("details");
    if (details) details.open = true;
    input?.focus();
  }, [profileSshError]);
  const profileSaveInFlight = useRef(false);
  const [directoryListing, setDirectoryListing] = useState<DirectoryListing | null>(null);
  const directoryRequest = useRef(0);
  const directoryPendingButton = useRef<HTMLButtonElement | null>(null);
  const directoryFocusAfterLoad = useRef<HTMLButtonElement | null>(null);
  const currentDirectoryRef = useRef<HTMLDivElement | null>(null);
  const [directoryError, setDirectoryError] = useState("");
  const [isDirectoryLoading, setDirectoryLoading] = useState(false);
  useLayoutEffect(() => {
    const previous = directoryFocusAfterLoad.current;
    directoryFocusAfterLoad.current = null;
    const current = currentDirectoryRef.current;
    if (previous && !previous.isConnected && current && current.ownerDocument.activeElement === current.ownerDocument.body) {
      current.focus({ preventScroll: true });
      current.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [directoryListing]);
  const [temporarySecrets, setTemporarySecrets] = useState<Record<string, { endpoint: string; value: string }>>({});
  const sessionPasswords = useMemo(() => {
    const result: Record<string, string> = {};
    for (const profile of profiles) {
      const entry = temporarySecrets[profile.id];
      if (entry && entry.endpoint === endpointKey(profile)) result[profile.id] = entry.value;
    }
    return result;
  }, [temporarySecrets, profiles]);
  const [metadataByProfile, setMetadataByProfile] = useState<Record<string, MetadataMap>>({});
  const [unassignedMetadata, setUnassignedMetadata] = useState<MetadataMap>({});
  const threadMetadata = metadataByProfile[selectedProfileId] ?? emptyMetadata;
  const hiddenThreadIds = useMemo(() => Object.keys(threadMetadata).filter(id => threadMetadata[id]?.hidden), [threadMetadata]);
  const [hiddenChatsOwner, setHiddenChatsOwner] = useState("");
  const hiddenChatsFromSidebar = useRef(false);
  const showHiddenChats = Boolean(hiddenChatsOwner && hiddenChatsOwner === selectedProfileId);
  function applyMetadata(profileId: string, id: string, change: Partial<ThreadMetadata>) {
    setMetadataByProfile(current => {
      const bucket = current[profileId] ?? emptyMetadata;
      const metadata = { ...bucket[id], ...change };
      const updated = { ...bucket, [id]: metadata };
      if (!hasThreadMetadata(metadata)) delete updated[id];
      return { ...current, [profileId]: updated };
    });
  }
  const pins = useThreadPins((profileId, id, pinned) => applyMetadata(profileId, id, { pinned: pinned || undefined }));
  const threadOrderStore = useThreadOrders();
  const threadOrders = threadOrderStore.orders;
  const orderPhase = threadOrderStore.phases[selectedProfileId];
  const [historyListRevision, setHistoryListRevision] = useState(0);
  const preferenceStore = usePreferences(defaultPreferences, (before, after) => {
    if (before.historyLimit !== after.historyLimit) setHistoryListRevision(value => value + 1);
  });
  const { values: preferences, current: preferencesRef, loaded: preferencesLoaded, enterToSendRecovery } = preferenceStore;
  const [isSettingsOpen, setSettingsOpen] = useState(false);
  const [cliStatus, setCliStatus] = useState<CodexCliStatus | null>(null);
  const [accountRateLimits, setAccountRateLimits] = useState<AccountRateLimits | null>(null);
  const [cliProfileId, setCliProfileId] = useState("");
  const [cliPhase, setCliPhase] = useState<"idle" | "checking" | "checked" | "updating" | "updated">("idle");
  const [bannerError, setError] = useState<string | {
    text: string; threadId: string; operation: "archiveThread" | "unarchiveThread";
  } | {
    text: string; threadId: string; turnId: string; operation: "interrupt";
  }>("");
  const error = typeof bannerError === "string" ? bannerError : bannerError.text;
  const [logs, setLogs] = useState<Array<{ id: number; text: string }>>([]);
  const logSequence = useRef(0);
  const [runtimeBusy, setBusy] = useState(false);
  const [taskStartedAt, setTaskStartedAt] = useState<number | null>(null);
  const [taskCompletedAt, setTaskCompletedAt] = useState<number | null>(null);
  const [taskActivity, setTaskActivity] = useState("Готовлю задачу");
  const [isTaskStopping, setTaskStopping] = useState(false);
  const [taskTokens, setTaskTokens] = useState<TaskTokenStats | null>(null);
  const [loadingThreadId, setLoadingThreadId] = useState("");
  const pendingCreation = useRef<{ viewId: number; profileId: string } | null>(null);
  const [creatingChat, setCreatingChat] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [olderPending, setOlderPending] = useState(false);
  const [followingOutput, setFollowingOutput] = useState(true);
  const [latestPlan, setLatestPlan] = useState<{
    profileId: string; threadId?: string; steps: Array<{ step: string; status: string }>;
  } | null>(null);
  const [planExpanded, setPlanExpanded] = useState(false);
  const turnSteering = useTurnSteering();
  const [openStepGroups, setOpenStepGroups] = useState<Record<string, boolean>>({});
  const [threadMenu, setThreadMenu] = useState<{
    thread: CodexThread;
    x: number;
    y: number;
    opener: HTMLElement;
  } | null>(null);
  const [projectMenu, setProjectMenu] = useState<{
    profile: CodexProfile;
    x: number;
    y: number;
    opener: HTMLElement;
  } | null>(null);
  const [deletingProfile, setDeletingProfile] = useState<CodexProfile | null>(null);
  const [isComposerMenuOpen, setComposerMenuOpen] = useState(false);
  const [openComposerSubmenu, setOpenComposerSubmenu] = useState<"model" | "speed" | null>(null);
  const [renamingThread, setRenamingThread] = useState<CodexThread | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameOpenerRef = useRef<HTMLElement | null>(null);
  const chatSearchRef = useRef<HTMLInputElement>(null);
  const renamePending = useRef(false);
  useLayoutEffect(() => {
    if (renamingThread) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    } else if (renameOpenerRef.current) {
      const opener = renameOpenerRef.current;
      renameOpenerRef.current = null;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (opener.isConnected) opener.focus({ preventScroll: true });
      else if (chatSearchRef.current && !chatSearchRef.current.disabled) {
        chatSearchRef.current.focus({ preventScroll: true });
        chatSearchRef.current.select();
      }
    }
  }, [renamingThread]);
  const [deletingThread, setDeletingThread] = useState<CodexThread | null>(null);
  const deletions = useThreadDeletions();
  const hiding = useThreadHiding();
  const [isCommandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [isSettingsClosing, setSettingsClosing] = useState(false);
  const [taskQueue, setTaskQueue] = useState<QueuedTask[]>([]);
  const [recentSummary, setLastTaskSummary] = useState<TaskSummary | null>(null);
  const [filePanel, setFilePanel] = useState<FilePanelState>({
    open: false,
    loading: false,
    contentRevision: 0
  });
  const listedDirectory = filePanel.listing?.currentPath || ".";
  const fileSearchInput = useRef<HTMLInputElement>(null);
  const fileRequests = useRef({ preview: 0, names: 0, contents: 0 });
  const preview = useMemo(() => fileMatchPreview(filePanel.file, filePanel.selectedMatch?.match), [filePanel.file, filePanel.selectedMatch]);
  const previousFileMatch = !!preview && filePanel.selectedMatch?.queryRevision !== filePanel.contentRevision;
  const previousFilePreview = previousFileMatch && !preview?.notice;
  const activeFileMatch = previousFileMatch ? null : preview;
  const mcpSequence = useRef(0);
  const pendingMcpStatus = useRef<{ viewId: number; signal: AbortSignal } | null>(null);
  const [mcpRuntimeStatus, setMcpRuntimeStatus] = useState<McpRuntimeStatus>({ phase: "idle" });
  const mcpServerStatus = mcpRuntimeStatus.phase === "ready" ? mcpRuntimeStatus.result : null;
  const [templatesPanel, setTemplatesPanel] = useState<TemplatesPanelState>({ open: false });
  const [timelinePanel, setTimelinePanel] = useState<TimelinePanelState>({ open: false });
  const [isTerminalOpen, setTerminalOpen] = useState(false);
  const terminalDrawerRef = useRef<HTMLElement>(null);
  const terminalPosition = useRef<TerminalViewportPosition | null>(null);
  const [terminalSession, renderTerminalSession] = useState<TerminalSessionState | null>(null);
  const terminalRunning = terminalSession?.running === true;
  const terminalSessionAction = terminalRunning ? "Завершить сессию" : "Новая сессия";
  const terminalSessionRef = useRef<TerminalSessionState | null>(null);
  const terminalOutputFilter = useRef<TerminalOutputFilter | null>(null);
  const terminalLine = useTerminalInput(selectedProfileId);
  function setTerminalSession(change: TerminalSessionState | null | ((session: TerminalSessionState | null) => TerminalSessionState | null)) {
    const previous = terminalSessionRef.current;
    const next = typeof change === "function" ? change(previous) : change;
    if (previous === next) return;
    if (previous?.id !== next?.id) terminalOutputFilter.current = next ? new TerminalOutputFilter() : null;
    terminalSessionRef.current = next;
    renderTerminalSession(next);
  }
  const [secretState, setSecretState] = useState<SecretStatusState>({ phase: "idle" });
  const secretStatus = secretState.phase === "ready" ? secretState.result : null;
  const secretCheckRef = useRef<symbol | null>(null);
  const [appUpdates, setAppUpdates] = useState<Partial<Record<AppPreferences["appUpdateChannel"], AppUpdatePanelState>>>({});
  const pendingUpdateChecks = useRef(new Set<AppPreferences["appUpdateChannel"]>());
  const appUpdate = appUpdates[preferences.appUpdateChannel] || { loading: false };
  const [isJournalOpen, setJournalOpen] = useState(false);
  const composerKey = workspaceChatKey(selectedProfileId, activeThread?.id || "new");
  const composerBoxRef = useRef<HTMLDivElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const slashSuggestionsRef = useRef<HTMLDivElement>(null);
  const [dismissedSlash, setDismissedSlash] = useState<{ owner: string; text: string } | null>(null);
  const composerSettingsButtonRef = useRef<HTMLButtonElement>(null);
  const composerSettingsPopoverRef = useRef<HTMLDivElement>(null);
  const composerCatalogFocus = useRef<{ option: HTMLButtonElement; section: Element | null } | null>(null);
  const draftSelection = useDraftSelection(composerInputRef, composerKey);
  const mentions = useComposerMention(composerInputRef, composerKey, input, setInput);
  const skillMentionQuery = mentions.mention?.kind === "skill" ? mentions.mention.query : null;
  const fileMentionQuery = mentions.mention?.kind === "file" ? mentions.mention.query : undefined;
  const skillCatalog = useSkillCatalog();
  const mentionPickerOpen = Boolean(mentions.mention && selectedProfileId && connection === "connected");
  const skillPickerOpen = mentionPickerOpen && skillMentionQuery !== null;
  const catalog = skillCatalog.state;
  const skills = catalog.phase === "ready" && catalog.profile === selectedProfileId ? catalog.skills : null;
  // Files are drafts too, but must not be written to browser storage.
  const [attachmentDrafts, setAttachmentDrafts] = useState<Record<string, ComposerAttachment[]>>({});
  const attachmentDraftsRef = useRef(attachmentDrafts);
  const [fileImportQueues] = useState(() => new DraftFileReads());
  const [fileFeedback, setFileFeedback] = useState<Record<string, { reading: boolean; notice: string }>>({});
  const activeVisibility = activeThread ? hiding.notices[composerKey] : undefined;
  const activeHide = activeVisibility?.action === "hide" ? activeVisibility : undefined;
  const steerNotice = turnSteering.notices[composerKey];
  const steering = steerNotice?.phase === "sending";
  const attachments = attachmentDrafts[composerKey] ?? [];
  const filePreviewAlreadyAttached = Boolean(filePanel.file && hasFileMention(attachments, filePanel.file.path));
  const filePreviewBinaryReasonId = filePanel.file?.binary ? "file-preview-binary-reason" : undefined;
  const readingFiles = fileFeedback[composerKey]?.reading ?? false;
  const attachmentNotice = fileFeedback[composerKey]?.notice ?? "";
  function updateFileFeedback(change: { reading?: boolean; notice?: string }, key = composerKey) {
    setFileFeedback(previous => {
      const state = { ...(previous[key] ?? { reading: false, notice: "" }), ...change };
      const next = { ...previous };
      if (state.reading || state.notice) next[key] = state;
      else delete next[key];
      return next;
    });
  }
  function changeAttachments(key: string, update: (previous: ComposerAttachment[]) => ComposerAttachment[]) {
    const next = { ...attachmentDraftsRef.current };
    const items = update(next[key] ?? []);
    if (items.length) next[key] = items;
    else delete next[key];
    attachmentDraftsRef.current = next;
    setAttachmentDrafts(next);
  }
  function setAttachments(update: ComposerAttachment[] | ((previous: ComposerAttachment[]) => ComposerAttachment[])) {
    changeAttachments(composerKey, typeof update === "function" ? update : () => update);
  }

  function adoptCreatedDraft(profileId: string, threadId: string) {
    const from = workspaceChatKey(profileId, "new"), to = workspaceChatKey(profileId, threadId);
    if (from === to) return;
    const files = attachmentDraftsRef.current[from];
    if (files?.length) {
      changeAttachments(to, current => [...files, ...current]);
      changeAttachments(from, () => []);
    }
    fileImportQueues.move(from, to);
    setFileFeedback(previous => {
      if (!previous[from]) return previous;
      const next = { ...previous, [to]: { reading: fileImportQueues.has(to), notice: previous[to]?.notice || previous[from].notice } };
      delete next[from];
      return next;
    });
    setWorkspaceState(current => {
      if (!current.drafts[from]) return current;
      const drafts = { ...current.drafts };
      if (!drafts[to]?.text) drafts[to] = drafts[from];
      delete drafts[from];
      return { ...current, drafts };
    });
  }
  function finishCreation() {
    pendingCreation.current = null;
    setCreatingChat(false);
  }
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequest[]>([]);
  const approvalGestures = useApprovalGestures();
  const [showArchivedThreads, setShowArchivedThreads] = useState(false);
  const [recoveryTask, setRecoveryTask] = useState<StoredActiveTask | null>(() => readStoredActiveTask());
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [isReconnectPaused, setReconnectPaused] = useState(false);
  const [recentProjectPaths, setRecentProjectPaths] = useState<string[]>(() => readRecentProjectPaths());
  const [isSidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const focusedProject = !isSidebarCollapsed && focusedProjectId
    ? profiles.find(profile => profile.id === focusedProjectId)
    : undefined;
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>("appearance");
  const [systemThemeIsDark, setSystemThemeIsDark] = useState(
    () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches)
  );
  const shellRef = useRef<HTMLElement | null>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const activeProjectButtonRef = useRef<HTMLButtonElement>(null);
  const welcomeConnectionButtonRef = useRef<HTMLButtonElement>(null);
  const connectionFocusSource = useRef<HTMLButtonElement | null>(null);
  const connectionView = useRef(0);
  const sidebarSeparatorRef = useRef<HTMLDivElement>(null);
  const sidebarMotionQueryRef = useRef<MediaQueryList | null>(null);
  const sidebarSpringRef = useRef<{
    frame: number | null;
    timer: number | null;
    value: number;
    velocity: number;
    target: number;
  } | null>(null);
  const sidebarDragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    history: Array<{ t: number; x: number }>;
  } | null>(null);
  const finishSidebarMotionRef = useRef<((target: number) => void) | null>(null);
  const [isTaskCenterOpen, setTaskCenterOpen] = useState(false);
  const [isProjectWorkbenchOpen, setProjectWorkbenchOpen] = useState(false);
  const [isResponseInspectorOpen, setResponseInspectorOpen] = useState(false);
  const [isSocketReady, setSocketReady] = useState(false);
  const [recoveringTransport, setRecoveringTransport] = useState(false);
  const [workspaceView] = useState(openWorkspaceView);
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>(workspaceView.initial);

  const wsRef = useRef<WebSocket | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const historyEarlierRef = useRef<HTMLButtonElement | null>(null);
  const olderPendingRef = useRef(false);
  const transcriptViewportHeight = useRef(0);
  const draftLayoutFrame = useRef<number | null>(null);
  const restoreClampedTail = useRef(false);
  const followingRef = useRef(true);
  const prependAnchor = useRef<{ element: Element; viewportTop: number } | null>(null);
  const viewId = useRef(0);
  const viewSequence = useRef(0);
  const pendingFork = useRef<{ id: number; originView: number; profileId: string; source: ForkSource } | null>(null);
  const [forkNotice, setForkNotice] = useState<ForkNotice | null>(null);
  const listId = useRef(0);
  const indexRequest = useRef(0);
  const listViewOwner = useRef("");
  const listScope = useRef<{ term: string; archived: boolean } | null>(null);
  const [listStatus, setListStatus] = useState<{ phase: "ready" | "loading" } | { phase: "error"; text: string }>({ phase: "ready" });
  const [searchIndex, setSearchIndex] = useState<CodexThread[]>([]);
  const wantedProfile = useRef("");
  const restoreOnSocketOpen = useRef(false);
  const liveCallbacks = useRef({ handleServerMessage, connectProject });
  const sessionPasswordsRef = useRef(sessionPasswords);
  const temporarySecretsRef = useRef(temporarySecrets);
  const searchRef = useRef(search);
  const didRestoreThreadRef = useRef(false);
  const restoreThreadIdRef = useRef<string | undefined>(undefined);
  const settingsVisibleRef = useRef(false);
  const settingsCloseTimerRef = useRef<number | null>(null);
  const keyboardPalette = useRef(false);
  const selectedProfileIdRef = useRef("");
  const selectedProfileRef = useRef<CodexProfile | null>(null);
  const activeThreadRef = useRef<CodexThread | null>(null);
  const connectionRef = useRef<ConnectionState>("idle");
  const manualDisconnectRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const taskQueueRef = useRef<QueuedTask[]>([]);
  const taskStartedAtRef = useRef<number | null>(null);
  const taskTokensRef = useRef<TaskTokenStats | null>(null);
  const taskCommandsRef = useRef<TaskCommandSummary[]>([]);
  const taskFilesRef = useRef<FileSummary[]>([]);
  const activeTaskIdentityRef = useRef<ActiveTurnIdentity>({});
  const compaction = useChatCompaction();
  const filePreviewRef = useRef<HTMLPreElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingTemplate = useRef<{ owner: string; prompt: string } | null>(null);
  useLayoutEffect(() => {
    if (templatesPanel.open || !pendingTemplate.current) return;
    const request = pendingTemplate.current;
    pendingTemplate.current = null;
    const editor = composerInputRef.current;
    if (!editor || editor.disabled || request.owner !== composerKey) return;
    const before = editor.value;
    const addition = (!before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n") + request.prompt;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(before.length, before.length);

    let cancelled = false;
    queueMicrotask(() => {
      const doc = editor.ownerDocument;
      if (cancelled || editor !== composerInputRef.current || editor.disabled || doc.activeElement !== editor || editor.value !== before) return;
      // Let the textarea record one native edit after the dialog closes.
      // A direct value replacement discards Chromium's undo history.
      try { doc.execCommand("insertText", false, addition); }
      catch { /* The controlled update below also covers an unavailable edit command. */ }
      setInput(current => current === before ? before + addition : current);
    });
    return () => { cancelled = true; };
  }, [templatesPanel.open, composerKey]);
  const profileImportRef = useRef<HTMLInputElement | null>(null);
  const profileTransferActionsRef = useRef<HTMLDivElement>(null);
  const profileTransfer = useProfileTransfer(loadProfiles, addLog);
  const didCheckAppUpdateRef = useRef(false);
  const workspaceStateRef = useRef(workspaceState);
  const commandDialogRef = useRef<HTMLDivElement | null>(null);
  const commandsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsDialogRef = useRef<HTMLElement | null>(null);
  const enterToSendToggleRef = useRef<HTMLInputElement | null>(null);
  useDialogFocus(settingsDialogRef, isSettingsOpen);
  useDialogFocus(commandDialogRef, isCommandOpen);
  useLayoutEffect(() => {
    if (isCommandOpen && keyboardPalette.current) commandDialogRef.current?.querySelector("input")?.focus();
  }, [isCommandOpen]);
  useLayoutEffect(() => {
    if (isTerminalOpen) terminalDrawerRef.current?.querySelector<HTMLElement>(".terminal-output")?.focus({ preventScroll: true });
  }, [isTerminalOpen]);
  useLayoutEffect(() => { liveCallbacks.current = { handleServerMessage, connectProject }; });
  const settingsBodyRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const body = settingsBodyRef.current;
    const button = body?.ownerDocument.activeElement;
    if (!profileTransfer.notice || !body || !(button instanceof HTMLButtonElement) ||
        !profileTransferActionsRef.current?.contains(button)) return;
    // A wrapping status can push the focused transfer button below the drawer.
    // Reveal it without moving focus or scrolling any other surface.
    const top = body.getBoundingClientRect().top + body.clientTop;
    const { top: start, bottom: end } = button.getBoundingClientRect();
    const bottom = top + body.clientHeight;
    if (end > bottom - 4) body.scrollTop += end - bottom + 4;
    else if (start < top + 4) body.scrollTop += start - top - 4;
  }, [profileTransfer.notice]);
  const themeSnapTimerRef = useRef<number | null>(null);
  const activeWorkspaceTaskIdRef = useRef("");
  const activeReview = useRef<{ id: string; key: string } | null>(null);
  const [reviewErrors, setReviewErrors] = useState<Record<string, string>>({});
  // Only retain the payload until the server acknowledges or rejects the send.
  const pendingSends = useRef(new Map<string, { chatKey: string; text: string; attachments: ComposerAttachment[]; phase: "checkpoint" | "sent" }>());
  const deferredStop = useRef("");
  const pendingInterrupt = useRef<{ viewId: number; threadId: string; turnId: string } | null>(null);
  const backgroundTask = runtimeBusy && Boolean(activeTaskIdentityRef.current.threadId && activeTaskIdentityRef.current.threadId !== activeThread?.id);
  const isBusy = runtimeBusy && !backgroundTask;
  const pendingWorkspaceTabRef = useRef<WorkspaceChatTab | null>(null);
  const workspaceSaveTimerRef = useRef<number | null>(null);
  const didAutoConnectWindowRef = useRef(false);

  const availableProfileIds = useMemo(() => new Set(profiles.map(profile => profile.id)), [profiles]);
  const selectedProfile = useMemo(
    () => profiles.find((profile) => profile.id === selectedProfileId),
    [profiles, selectedProfileId]
  );
  const selectedModelValue = selectedProfile?.model ?? "";
  const quickCommands = useMemo(() => defaultQuickCommands(selectedProfile), [selectedProfile]);
  const projectScope = selectedProfile ? JSON.stringify([selectedProfile.id, endpointKey(selectedProfile), selectedProfile.projectPath]) : "";
  const commandRunner = useProjectCommands(projectScope, quickCommands[0]);
  const healthPanel = useProjectInspection<ProjectHealth>(projectScope);
  const diffPanel = useProjectInspection<ProjectDiff>(projectScope);
  const { diffParts, diffStatus } = useMemo(() => {
    const patch = diffPanel.result?.diff ?? "";
    const indexStart = diffPanel.result?.indexDiffStart;
    const split = patch && indexStart !== undefined && Number.isInteger(indexStart) && indexStart >= 0 && indexStart <= patch.length;
    const parts = split ? [
      { id: "worktree", title: "Рабочее дерево", patch: patch.slice(0, indexStart) },
      { id: "index", title: "В индексе", patch: patch.slice(indexStart) }
    ].filter(part => part.patch) : [{ id: "diff", title: "Diff", patch }];
    return {
      diffParts: parts.map(part => ({ ...part, lines: part.patch ? formatDiffLines(part.patch) : [] })),
      diffStatus: formatDiffStatus(diffPanel.result?.status ?? "")
    };
  }, [diffPanel.result]);
  const diffHasUntracked = diffPanel.open && /^\?\? /m.test(diffPanel.result?.status ?? "");
  const showPatchScope = diffHasUntracked && !diffPanel.caption;
  const mcpPanel = useProjectInspection<McpStatus>(projectScope);
  const modelOptions = useMemo(() => {
    const options = modelPickerOptions(availableModels);
    if (selectedModelValue && !options.some((option) => option.value === selectedModelValue)) {
      options.push({
        value: selectedModelValue,
        label: selectedModelValue,
        shortLabel: selectedModelValue.replace(/^gpt-/, "")
      });
    }
    return options;
  }, [availableModels, selectedModelValue]);
  const selectedCatalogModel = useMemo(
    () => modelForSelection(availableModels, selectedModelValue),
    [availableModels, selectedModelValue]
  );
  const reasoningLevel = effectiveReasoningLevel(selectedCatalogModel, preferences.reasoningLevel);
  const serviceTier = serviceTierForSpeed(selectedCatalogModel, preferences.responseSpeed);
  const responseSpeed = serviceTier ? "fast" : "standard";
  const turnSettings = useMemo(() => ({
    model: selectedModelValue || null,
    effort: reasoningLevel ? reasoningEffortForPreference(reasoningLevel) : null,
    serviceTier
  } satisfies TurnModelOptions), [selectedModelValue, reasoningLevel, serviceTier]);
  const turnSettingsRef = useRef(turnSettings);
  useLayoutEffect(() => { turnSettingsRef.current = turnSettings; }, [turnSettings]);
  const availableReasoningOptions = useMemo(() => {
    if (!selectedCatalogModel) return reasoningOptions;
    return reasoningOptions.filter((option) =>
      modelSupportsReasoning(selectedCatalogModel, option.value)
    );
  }, [selectedCatalogModel]);
  const availableSpeedOptions = useMemo(() => {
    if (!selectedCatalogModel || serviceTierForSpeed(selectedCatalogModel, "fast")) {
      return speedOptions;
    }
    return speedOptions.filter((option) => option.value === "standard");
  }, [selectedCatalogModel]);
  useLayoutEffect(() => {
    const previous = composerCatalogFocus.current;
    composerCatalogFocus.current = null;
    const popover = composerSettingsPopoverRef.current;
    if (!previous || previous.option.isConnected || !popover ||
        popover.ownerDocument.activeElement !== popover.ownerDocument.body) return;
    const section = previous.section;
    const fallback = section && popover.contains(section)
      ? section.querySelector<HTMLButtonElement>(".popover-disclosure, .popover-option:not(:disabled)")
      : null;
    (fallback ?? composerSettingsButtonRef.current)?.focus();
  }, [availableModels]);
  useEffect(() => {
    if (!isComposerMenuOpen) return;
    const menu = composerSettingsPopoverRef.current;
    const view = menu?.ownerDocument.defaultView;
    if (!menu || !view) return;
    let frame = 0;
    const keepModelOptionVisible = () => {
      if (frame) return;
      frame = view.requestAnimationFrame(() => {
        frame = 0;
        const focused = menu.ownerDocument.activeElement;
        if (!(focused instanceof HTMLElement) || !menu.contains(focused) || !focused.getClientRects().length) return;
        // Zoom can switch from the compact scroller to two nested desktop ones.
        // Reveal the row only inside this menu, starting with the innermost scroller.
        for (let box = focused.parentElement; box && menu.contains(box); box = box.parentElement) {
          if (!box.clientHeight || box.scrollHeight <= box.clientHeight || !/^(auto|scroll)$/.test(view.getComputedStyle(box).overflowY)) continue;
          const row = focused.getBoundingClientRect();
          const edge = box.getBoundingClientRect().top + box.clientTop;
          const padding = Math.min(4, Math.max(0, (box.clientHeight - row.height) / 2));
          const top = edge + padding, bottom = edge + box.clientHeight - padding;
          if (row.height >= box.clientHeight || row.top < top) box.scrollTop += row.top - top;
          else if (row.bottom > bottom) box.scrollTop += row.bottom - bottom;
        }
      });
    };
    view.addEventListener("resize", keepModelOptionVisible);
    return () => {
      view.removeEventListener("resize", keepModelOptionVisible);
      if (frame) view.cancelAnimationFrame(frame);
    };
  }, [isComposerMenuOpen]);
  const approvalRequest = approvalRequests[0] ?? null;
  const mcpElicitation = useMemo(() => approvalRequest?.method === mcpElicitationMethod
    ? parseMcpElicitation(approvalRequest.params) : null, [approvalRequest]);
  const commandApprovalReason = approvalRequest?.method === "item/commandExecution/requestApproval" ? approvalRequest.params?.reason : undefined;

  useLayoutEffect(() => {
    selectedProfileIdRef.current = selectedProfileId;
    closeFilePanel();
  }, [selectedProfileId]);

  useEffect(() => {
    selectedProfileRef.current = selectedProfile ?? null;
  }, [selectedProfile]);

  useEffect(() => {
    activeThreadRef.current = activeThread;
  }, [activeThread]);

  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  const flushWorkspaceSave = useCallback(() => {
    if (workspaceSaveTimerRef.current === null) return;
    window.clearTimeout(workspaceSaveTimerRef.current);
    workspaceSaveTimerRef.current = null;
    workspaceView.save(workspaceStateRef.current);
  }, [workspaceView]);

  useLayoutEffect(() => {
    workspaceStateRef.current = workspaceState;
    if (workspaceSaveTimerRef.current !== null) {
      window.clearTimeout(workspaceSaveTimerRef.current);
    }
    workspaceSaveTimerRef.current = window.setTimeout(flushWorkspaceSave, 160);
  }, [workspaceState, flushWorkspaceSave]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushWorkspaceSave();
    };
    window.addEventListener("pagehide", flushWorkspaceSave);
    window.addEventListener("beforeunload", flushWorkspaceSave);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flushWorkspaceSave);
      window.removeEventListener("beforeunload", flushWorkspaceSave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      flushWorkspaceSave();
    };
  }, [flushWorkspaceSave]);

  useEffect(() => {
    uiStorage().setItem(sidebarCollapsedStorageKey, isSidebarCollapsed ? "1" : "0");
  }, [isSidebarCollapsed]);

  function replaceQueue(next: QueuedTask[]) {
    taskQueueRef.current = next;
    setTaskQueue(next);
  }

  useEffect(() => {
    taskStartedAtRef.current = taskStartedAt;
  }, [taskStartedAt]);

  useEffect(() => {
    taskTokensRef.current = taskTokens;
  }, [taskTokens]);

  const projectGroups = useMemo(() => {
    const groups = new Map<string, CodexProfile[]>();
    profiles.forEach((profile) => {
      const key = endpointKey(profile);
      const group = groups.get(key);
      if (group) group.push(profile);
      else groups.set(key, [profile]);
    });
    return Array.from(groups.entries()).map(([key, group]) => ({
      key,
      name: serverNameOf(group[0]),
      label: serverLabelOf(group[0]),
      port: group[0].mode === "ssh" ? group[0].port : undefined,
      pathHints: projectPathHints(group),
      profiles: group
    }));
  }, [profiles]);

  const visibleThreads = useMemo(
    () => {
      const query = search.trim().toLocaleLowerCase();
      const results = new Map(threads.map(t => [t.id, t]));
      if (query) for (const thread of searchIndex) {
        if (!results.has(thread.id) && threadMetadata[thread.id]?.title?.toLocaleLowerCase().includes(query)) {
          results.set(thread.id, thread);
        }
      }
      return [...results.values()].filter(t => !threadMetadata[t.id]?.hidden);
    }, [threads, threadMetadata, search, searchIndex]
  );

  const manualOrder = !showArchivedThreads && threadOrders ? threadOrders[selectedProfileId] : undefined;
  const reorderEnabled = Boolean(threadOrders && orderPhase !== "saving" && connection === "connected" && wantedProfile.current === selectedProfileId && !search.trim() && !showArchivedThreads);
  const sortedThreads = useMemo(
    () => {
      const ranks = (ids?: string[]) => new Map(ids?.map((id, index) => [id, index]));
      const pinnedRanks = ranks(manualOrder?.pinned), recentRanks = ranks(manualOrder?.recent);
      return [...visibleThreads].sort((left, right) => {
        const leftPinned = threadMetadata[left.id]?.pinned ? 1 : 0;
        const rightPinned = threadMetadata[right.id]?.pinned ? 1 : 0;
        if (leftPinned !== rightPinned) return rightPinned - leftPinned;
        const group = leftPinned ? pinnedRanks : recentRanks;
        const rankDifference = (group.get(left.id) ?? -1) - (group.get(right.id) ?? -1);
        if (rankDifference) return rankDifference;
        return right.updatedAt - left.updatedAt;
      });
    },
    [visibleThreads, threadMetadata, manualOrder]
  );

  const pinnedThreads = useMemo(
    () => sortedThreads.filter((thread) => threadMetadata[thread.id]?.pinned),
    [sortedThreads, threadMetadata]
  );

  const recentThreads = useMemo(
    () => sortedThreads.filter((thread) => !threadMetadata[thread.id]?.pinned),
    [sortedThreads, threadMetadata]
  );

  const today = useLocalCalendarDay();
  const recentThreadGroups = useMemo(() => {
    if (manualOrder?.recent?.length) return recentThreads.length ? [{ label: "Мой порядок", items: recentThreads }] : [];
    const groups = new Map<string, CodexThread[]>();
    recentThreads.forEach((thread) => {
      const key = threadDateGroup(thread.updatedAt, today);
      const items = groups.get(key);
      if (items) items.push(thread);
      else groups.set(key, [thread]);
    });
    return Array.from(groups.entries()).map(([label, items]) => ({ label, items }));
  }, [recentThreads, manualOrder, today]);

  const turnDisplay = useMemo(() => buildTurnDisplay(messages), [messages]);

  const activeThreadTitle = displayTitleOf(
    activeThread,
    activeThread ? threadMetadata[activeThread.id] : undefined
  );
  const headerTitle = !activeThread && connection !== "connected"
    ? (selectedProfile ? projectTitleOf(selectedProfile) : "Рабочая область")
    : activeThreadTitle;
  const activeWorkspaceChatKey = selectedProfileId
    ? workspaceChatKey(selectedProfileId, activeThread?.id || "new")
    : null;
  const selectedModelOption = modelOptions.find((option) => option.value === selectedModelValue);
  const selectedModelLabel = selectedModelValue
    ? selectedModelOption?.shortLabel || selectedModelValue.replace(/^gpt-/, "")
    : "";
  const selectedReasoningOption = reasoningOptions.find(
    (option) => option.value === reasoningLevel
  );
  const selectedReasoningLabel = selectedReasoningOption?.label || "По умолчанию";
  const selectedSpeedLabel =
    speedOptions.find((option) => option.value === responseSpeed)?.label ||
    "скорость";
  const colorFallbackIsDark = preferences.theme === "dark" || (preferences.theme === "system" && systemThemeIsDark);
  const customAccent = useMemo(() => preferences.accentColor && readableAccent(preferences.accentColor, colorFallbackIsDark),
    [preferences.accentColor, colorFallbackIsDark]);
  const accentPickerValue = preferences.accentColor || (colorFallbackIsDark ? "#0a84ff" : "#007aff");
  const connectionPickerValue = preferences.connectionColor || (colorFallbackIsDark ? "#30d158" : "#248a3d");
  const userMessagePickerValue = preferences.userMessageColor || (colorFallbackIsDark ? "#293546" : "#e8eff8");
  const selectedCliStatus = cliProfileId === selectedProfileId ? cliStatus : null;
  const recordedRun = useMemo(() => activeThread?.id ? workspaceState.tasks.find(
    (task): task is WorkspaceTaskRecord & { status: TerminalTurnStatus } =>
      task.profileId === selectedProfileId && task.threadId === activeThread.id && task.completedAt != null &&
      (task.status === "completed" || task.status === "failed" || task.status === "interrupted")) : undefined,
  [workspaceState.tasks, selectedProfileId, activeThread?.id]);
  const lastTaskSummary = !isBusy && activeThread && recentSummary?.profileId === selectedProfileId &&
    recentSummary.threadId === activeThread.id && recentSummary.completedAt >= (recordedRun?.completedAt ?? 0) ? recentSummary : null;
  const inspectorFiles = isBusy ? taskFilesRef.current : lastTaskSummary?.files;
  const inspectorCommandCount = isBusy ? taskCommandsRef.current.length : lastTaskSummary?.commands.length ?? recordedRun?.metrics?.commandsRun;
  const planOwner = latestPlan?.threadId ?? activeTaskIdentityRef.current.threadId ?? lastTaskSummary?.threadId;
  const turnPlan = latestPlan?.profileId === selectedProfileId && planOwner === activeThread?.id ? latestPlan.steps : [];
  const finishedRun = isBusy ? undefined : lastTaskSummary ?? recordedRun;
  const elapsedMs = lastTaskSummary?.elapsedMs ?? recordedRun?.metrics?.durationMs ??
    (recordedRun?.completedAt != null && recordedRun.startedAt != null ? Math.max(0, recordedRun.completedAt - recordedRun.startedAt) : null);
  const visibleTokens = isBusy ? taskTokens : lastTaskSummary ? lastTaskSummary.tokens : (recordedRun?.metrics ? {
    input: recordedRun.metrics.inputTokens, output: recordedRun.metrics.outputTokens, total: recordedRun.metrics.totalTokens
  } : null);
  const taskTime = isBusy && taskStartedAt !== null ? <ElapsedTime start={taskStartedAt} end={null} format={formatDuration} /> :
    !isBusy && elapsedMs !== null ? formatDuration(elapsedMs) : "--";
  const showTaskStatus = isBusy || (taskCompletedAt !== null && lastTaskSummary?.completedAt === taskCompletedAt);
  const waitingForApproval = isBusy && approvalRequests.some(({ source }) => source.turnId &&
    source.turnId === activeTaskIdentityRef.current.turnId && source.threadId === activeTaskIdentityRef.current.threadId);
  const taskStatusLabel = isBusy
    ? (waitingForApproval ? "Жду подтверждения" : isTaskStopping ? "Останавливаю задачу" : taskActivity)
    : finishedRun?.status === "interrupted" ? "Остановлено" : finishedRun?.status === "failed" ? "Ошибка" : "Готово";
  const taskTokenLabel = formatTokens(visibleTokens);
  const hasStoredSecret = Boolean(
    selectedProfileId && secretStatus?.storedProfileIds.includes(selectedProfileId)
  );
  const secretStatusLabel = secretState.phase === "loading" ? secretStatusChecking
    : secretState.phase === "failed" ? secretStatusCheckFailed
    : secretStatus?.available ? (hasStoredSecret ? "Пароль сохранён" : "Пароль не сохранён")
    : secretStatus?.reason || "Статус хранилища неизвестен";
  const editingSameEndpoint = editingProfile?.mode === "ssh" && endpointKey(editingProfile) === endpointKey(draft);
  const draftHasStoredSecret = editingSameEndpoint && secretStatus?.storedProfileIds.includes(editingProfile.id);
  const profileSecretHint = secretState.phase === "failed" ? secretStatusCheckFailed
    : secretState.phase !== "ready" ? secretStatusChecking
    : !secretState.result.available ? "Защищённое хранилище недоступно. Пароль будет действовать только в этом окне."
    : draftHasStoredSecret ? "Пароль уже сохранён. Оставьте поле пустым, чтобы не менять его."
    : "При сохранении проекта пароль будет зашифрован на этом устройстве.";
  const appUpdateLabel = appUpdate.loading
    ? "проверяю"
    : appUpdate.error ? "не удалось проверить" : appUpdate.result?.updateAvailable
      ? `доступна ${appUpdate.result.latest}`
      : appUpdate.result?.latest
        ? "актуально"
        : "не проверено";
  const timelineStepCount = messages.filter((message) => message.role !== "user").length;
  const timelineUserCount = messages.filter((message) => message.role === "user").length;
  const timelineCommandCount = messages.filter((message) => message.role === "tool" && message.title?.startsWith("Команда")).length;
  const timelineFileCount = turnDisplay.reduce((count, turn) => count + turn.files.length, 0);
  const activeTaskCount = Math.max(
    workspaceState.tasks.filter((task) => task.status === "running" || task.status === "waiting").length,
    isBusy ? 1 : 0
  );

  useEffect(() => {
    const saved = readStoredUiState();
    if (saved.activeThreadId) {
      // The old two fields were written independently. Only the persisted
      // active workspace tab can establish which project owned that selection.
      const { openTabs, activeChatKey } = workspaceView.initial;
      const owner = openTabs.find(tab => tab.threadId === saved.activeThreadId && workspaceChatKey(tab.profileId, tab.threadId) === activeChatKey);
      const lastThreadByProfile = { ...saved.lastThreadByProfile };
      if (owner && !lastThreadByProfile[owner.profileId]) lastThreadByProfile[owner.profileId] = owner.threadId;
      writeStoredUiState({ lastThreadByProfile, activeThreadId: undefined }, saved);
    }
    void loadProfiles().catch(cause => setError(cause instanceof Error ? cause.message : "Не удалось загрузить список проектов."));
    snapThemeChanges();
    void preferenceStore.load();
    void loadThreadMetadata();
    void loadSecretStatus();
    return () => {
      if (themeSnapTimerRef.current) {
        window.clearTimeout(themeSnapTimerRef.current);
      }
      document.documentElement.classList.remove("theme-snap");
    };
  }, []);

  useEffect(() => {
    if (!preferencesLoaded || didCheckAppUpdateRef.current || !preferences.autoCheckAppUpdates) return;
    didCheckAppUpdateRef.current = true;
    void checkAppUpdate();
  }, [preferencesLoaded, preferences.autoCheckAppUpdates]);

  useEffect(() => {
    window.codexRemote?.setTheme?.(preferences.theme).catch(() => undefined);
  }, [preferences.theme]);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const onChange = (event: MediaQueryListEvent) => setSystemThemeIsDark(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const shell = shellRef.current;
    if (shell && !readSidebarCollapsed()) {
      const width = readStoredSidebarWidth();
      if (width !== null) shell.style.setProperty("--sidebar-width", `${width}px`);
    }
    const motionQuery = window.matchMedia?.(sidebarReducedMotionQuery);
    sidebarMotionQueryRef.current = motionQuery ?? null;
    // Both an invisible window and a live reduce-motion change should end
    // a running spring without leaving the frame or fallback timer active.
    const settle = () => {
      const spring = stopSidebarSpring();
      if (spring) finishSidebarMotionRef.current?.(spring.target);
    };
    const onVisibilityChange = () => { if (document.visibilityState === "hidden") settle(); };
    const onMotionChange = (event: MediaQueryListEvent) => { if (event.matches) settle(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    motionQuery?.addEventListener("change", onMotionChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery?.removeEventListener("change", onMotionChange);
      sidebarMotionQueryRef.current = null;
      stopSidebarSpring();
    };
  }, []);

  useLayoutEffect(() => {
    const handle = sidebarSeparatorRef.current;
    const pane = handle?.parentElement;
    if (!handle || !pane) return;
    // Keep assistive technology in sync with CSS breakpoints and pointer
    // movement without re-rendering the entire chat during a drag.
    const describe = (width: number) => {
      const px = Math.min(sidebarMaxWidth, Math.max(sidebarCollapsedWidth, Math.round(width)));
      handle.setAttribute("aria-valuenow", String(px));
      handle.setAttribute("aria-valuetext", px === sidebarCollapsedWidth ? "Свёрнута" : px + " пикселей");
    };
    describe(pane.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => describe(entry.borderBoxSize[0].inlineSize));
    observer.observe(pane, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (isBusy || taskCompletedAt === null) return;
    const timeout = window.setTimeout(() => setTaskCompletedAt(null), Math.max(0, taskCompletedAt + 12_000 - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [isBusy, taskCompletedAt]);

  useEffect(() => {
    return () => {
      if (settingsCloseTimerRef.current) {
        window.clearTimeout(settingsCloseTimerRef.current);
      }
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    sessionPasswordsRef.current = sessionPasswords;
    temporarySecretsRef.current = temporarySecrets;
  }, [sessionPasswords, temporarySecrets]);

  useEffect(() => {
    searchRef.current = search;
    writeStoredUiState({ search });
  }, [search]);

  useEffect(() => {
    const owner = JSON.stringify([selectedProfileId, connection, showArchivedThreads]);
    if (listViewOwner.current !== owner) {
      listViewOwner.current = owner;
      setSearchIndex([]);
      setThreads([]);
      indexRequest.current = 0;
      listScope.current = null;
      setListStatus({ phase: "ready" });
    }
    if (connection === "connected") {
      send({ type: "listThreads", searchTerm: "", archived: showArchivedThreads });
      if (searchRef.current) send({ type: "listThreads", searchTerm: searchRef.current, archived: showArchivedThreads });
    }
  }, [showArchivedThreads, connection, selectedProfileId, historyListRevision]);

  useEffect(() => {
    if (selectedProfileId) {
      writeStoredUiState({ selectedProfileId });
    }
  }, [selectedProfileId]);

  useEffect(() => {
    if (connection === "connected" && activeThread?.id) {
      rememberProjectThread(selectedProfileId, activeThread.id);
    }
  }, [activeThread?.id, selectedProfileId, connection]);

  useLayoutEffect(() => {
    if (!activeWorkspaceChatKey || connection !== "connected") return;
    setWorkspaceState((current) => {
      if (current.drafts[activeWorkspaceChatKey]?.text === input) return current;
      return {
        ...current,
        drafts: {
          ...current.drafts,
          [activeWorkspaceChatKey]: { text: input, updatedAt: Date.now() }
        }
      };
    });
  }, [activeWorkspaceChatKey, input, connection]);

  useEffect(() => {
    if (!activeThread || !selectedProfile) return;
    const key = workspaceChatKey(selectedProfile.id, activeThread.id);
    const tab: WorkspaceChatTab = {
      profileId: selectedProfile.id,
      threadId: activeThread.id,
      title: activeThreadTitle,
      path: selectedProfile.projectPath
    };
    setWorkspaceState((current) => ({
      ...current,
      activeChatKey: key,
      openTabs: current.openTabs.some(
        (item) => workspaceChatKey(item.profileId, item.threadId) === key
      )
        ? current.openTabs.map((item) =>
            workspaceChatKey(item.profileId, item.threadId) === key ? tab : item
          )
        : [...current.openTabs, tab].slice(-12)
    }));
  }, [activeThread?.id, activeThreadTitle, selectedProfile?.id, selectedProfile?.projectPath]);

  useEffect(() => {
    const pendingTab = pendingWorkspaceTabRef.current;
    if (!pendingTab || connection !== "connected" || pendingTab.profileId !== selectedProfileId) return;
    pendingWorkspaceTabRef.current = null;
    openWorkspaceChat(pendingTab);
  }, [connection, selectedProfileId]);

  function loadSkills(retry = false) {
    if (connectionRef.current !== "connected" || selectedProfileIdRef.current !== selectedProfileId) return;
    skillCatalog.request(selectedProfileId, viewId => send({ type: "listSkills", viewId, forceReload: retry }), retry);
  }
  useEffect(() => {
    if (skillPickerOpen) loadSkills();
    else if (catalog.phase === "failed") skillCatalog.reset();
  }, [skillPickerOpen, selectedProfileId, catalog.phase]);

  const skillMentionResults = useMemo(() => {
    if (skillMentionQuery === null || !skills) return [];
    const query = skillMentionQuery.trim().toLowerCase();
    if (!query) return skills.slice(0, 20);
    return skills
      .filter(
        (skill) =>
          skill.name.toLowerCase().includes(query) ||
          (skill.shortDescription || skill.description || "").toLowerCase().includes(query)
      )
      .slice(0, 20);
  }, [skillMentionQuery, skills]);

  useEffect(() => {
    if (!activeFileMatch?.activeLine) return;
    const container = filePreviewRef.current;
    if (!container) return;
    const target = container.querySelector(`[data-line="${activeFileMatch.activeLine}"]`);
    target?.scrollIntoView({ block: "center" });
  }, [activeFileMatch]);

  useEffect(() => {
    const closeTransientMenus = () => {
      setThreadMenu(null);
      setProjectMenu(null);
      setComposerMenuOpen(false);
      setOpenComposerSubmenu(null);
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key !== "Escape" && document.querySelector('[aria-modal="true"], .command-modal')) return;
      if (matchesCommandKey(event, "k")) {
        event.preventDefault();
        closeTransientMenus();
        openCommand(true);
        return;
      }
      if (matchesCommandKey(event, "j")) {
        event.preventDefault();
        closeTransientMenus();
        setTaskCenterOpen(true);
        return;
      }
      if (matchesCommandKey(event, "g", true)) {
        event.preventDefault();
        closeTransientMenus();
        if (selectedProfileIdRef.current) setProjectWorkbenchOpen(true);
        return;
      }
      if (event.key === "Escape") {
        closeTransientMenus();
        closeCommand();
        closeFilePanel();
        mcpPanel.close();
        setTemplatesPanel({ open: false });
        setTimelinePanel({ open: false });
        hideTerminalDrawer();
        closeSettings();
      }
    };

    window.addEventListener("click", closeTransientMenus);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("click", closeTransientMenus);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  useEffect(() => {
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    let disposed = false;
    let retry: number | undefined;
    let attempts = 0;
    function openSocket() {
      const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
      wsRef.current = socket;
      socket.onmessage = (event) => {
        if (!disposed && wsRef.current === socket) liveCallbacks.current.handleServerMessage(JSON.parse(event.data) as ServerMessage);
      };
      socket.onopen = () => {
        if (disposed || wsRef.current !== socket) return;
        attempts = 0;
        setSocketReady(true);
        if (restoreOnSocketOpen.current && !manualDisconnectRef.current && wantedProfile.current) {
          restoreOnSocketOpen.current = false;
          liveCallbacks.current.connectProject(wantedProfile.current, "retry");
        } else setRecoveringTransport(false);
      };
      socket.onclose = () => {
        if (disposed || wsRef.current !== socket) return;
        rememberConnectionFocus(welcomeConnectionButtonRef.current);
        finishCreation();
        skillCatalog.reset();
        setTerminalSession(null);
        leaveTaskConnection();
        restoreOnSocketOpen.current = Boolean(wantedProfile.current) && !manualDisconnectRef.current;
        connectionRef.current = "idle";
        clearMcpStatus();
        setSocketReady(false);
        setRecoveringTransport(true);
        setConnection("idle");
        setCodexStatus("connection closed");
        setBusy(false);
        setApprovalRequests([]);
        resetHistoryView();
        window.clearTimeout(reconnectTimerRef.current ?? undefined);
        retry = window.setTimeout(openSocket, Math.min(500 * 2 ** Math.min(attempts++, 4), 8000));
      };
    }
    openSocket();
    return () => { disposed = true; window.clearTimeout(retry); wsRef.current?.close(); };
  }, []);

  useEffect(() => {
    const requestedProfileId = requestedProfileIdRef.current;
    if (
      didAutoConnectWindowRef.current ||
      !requestedProfileId ||
      !isSocketReady ||
      !profiles.some((profile) => profile.id === requestedProfileId)
    ) {
      return;
    }
    didAutoConnectWindowRef.current = true;
    connectProject(requestedProfileId);
  }, [isSocketReady, profiles]);

  useLayoutEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    const anchor = prependAnchor.current;
    prependAnchor.current = null;
    if (anchor && el.contains(anchor.element)) {
      // Growth below this turn (e.g. a streaming answer) is not a prepend.
      el.scrollTop += anchor.element.getBoundingClientRect().top - anchor.viewportTop;
    } else if (followingRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  useLayoutEffect(() => {
    const el = transcriptRef.current;
    if (!el || !followingRef.current || draftLayoutFrame.current !== null) return;
    // A clear and a paste can change the viewport and then restore its
    // size within one frame. ResizeObserver won't see that clamp.
    draftLayoutFrame.current = window.requestAnimationFrame(() => {
      draftLayoutFrame.current = null;
      if (!restoreClampedTail.current) return;
      restoreClampedTail.current = false;
      if (followingRef.current) el.scrollTop = el.scrollHeight;
    });
  }, [input]);

  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    // Resizing the draft changes the history viewport without adding messages.
    const observer = new ResizeObserver(() => {
      transcriptViewportHeight.current = el.clientHeight;
      if (followingRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (draftLayoutFrame.current !== null) window.cancelAnimationFrame(draftLayoutFrame.current);
      draftLayoutFrame.current = null;
      restoreClampedTail.current = false;
    };
  }, []);

  useEffect(() => {
    if (
      connection !== "connected" ||
      didRestoreThreadRef.current ||
      activeThread ||
      loadingThreadId
    ) {
      return;
    }

    const storedThreadId = restoreThreadIdRef.current;
    const thread = storedThreadId && !threadMetadata[storedThreadId]?.hidden
      ? threads.find((item) => item.id === storedThreadId)
      : undefined;
    if (!thread) return;

    didRestoreThreadRef.current = true;
    selectThread(thread);
  }, [activeThread, connection, loadingThreadId, threads, threadMetadata]);

  async function loadProfiles() {
    const response = await fetch("/api/profiles");
    const data = (await response.json()) as { profiles: CodexProfile[]; error?: string };
    if (!response.ok || !Array.isArray(data?.profiles)) throw new Error(data?.error || "Не удалось загрузить список проектов.");
    setProfiles(data.profiles);
    setSelectedProfileId((current) => {
      if (current && data.profiles.some((profile) => profile.id === current)) {
        return current;
      }
      const requestedProfileId = requestedProfileIdRef.current;
      if (requestedProfileId && data.profiles.some((profile) => profile.id === requestedProfileId)) {
        return requestedProfileId;
      }
      const storedProfileId = initialUiState.selectedProfileId;
      if (storedProfileId && data.profiles.some((profile) => profile.id === storedProfileId)) {
        return storedProfileId;
      }
      return data.profiles[0]?.id || "";
    });
  }

  async function loadThreadMetadata() {
    const response = await fetch("/api/thread-metadata");
    const data = (await response.json()) as ThreadMetadataSnapshot;
    setMetadataByProfile(data.threadMetadataByProfile || {});
    setUnassignedMetadata(Object.fromEntries((data.unassignedThreadIds ?? []).map(id => [id, data.threadMetadata[id]])));
    threadOrderStore.setOrders(data.threadOrders || {});
  }

  async function persistOrder(change: OrderChange, focusId?: string) {
    if (!reorderEnabled) return;
    const profileId = selectedProfileId;
    if (!await threadOrderStore.save(profileId, change) || !focusId) return;
    requestAnimationFrame(() => {
      if (selectedProfileIdRef.current !== profileId) return;
      const row = document.querySelector<HTMLButtonElement>(`.thread-list [data-thread-id="${CSS.escape(focusId)}"] .thread-main`);
      if (document.activeElement === document.body || document.activeElement === row) row?.focus();
    });
  }

  function moveThread(sourceId: string, targetId: string, side: "before" | "after", focus = false) {
    const section: OrderSection = threadMetadata[sourceId]?.pinned ? "pinned" : "recent";
    const visibleIds = (section === "pinned" ? pinnedThreads : recentThreads).map(t => t.id);
    const source = visibleIds.indexOf(sourceId), target = visibleIds.indexOf(targetId);
    if (source < 0 || target < 0 || source === target || (side === "before" ? source === target - 1 : source === target + 1)) return;
    void persistOrder({ section, visibleIds, sourceId, targetId, side }, focus ? sourceId : undefined);
  }

  function neighbor(thread: CodexThread, delta: number) {
    const rows = threadMetadata[thread.id]?.pinned ? pinnedThreads : recentThreads;
    const index = rows.findIndex(row => row.id === thread.id);
    return index < 0 ? undefined : rows[index + delta];
  }

  async function updatePreferences(patch: Partial<AppPreferences>) {
    if (
      "theme" in patch ||
      "accentColor" in patch ||
      "connectionColor" in patch ||
      "userMessageColor" in patch
    ) {
      snapThemeChanges();
    }
    await preferenceStore.save(patch);
  }

  function snapThemeChanges() {
    document.documentElement.classList.add("theme-snap");
    if (themeSnapTimerRef.current) {
      window.clearTimeout(themeSnapTimerRef.current);
    }
    themeSnapTimerRef.current = window.setTimeout(() => {
      document.documentElement.classList.remove("theme-snap");
      themeSnapTimerRef.current = null;
    }, 100);
  }

  function resetDirectoryBrowser() {
    directoryRequest.current++;
    directoryPendingButton.current = null;
    directoryFocusAfterLoad.current = null;
    setDirectoryListing(null);
    setDirectoryError("");
    setDirectoryLoading(false);
  }

  function openSettings() {
    if (settingsCloseTimerRef.current) {
      window.clearTimeout(settingsCloseTimerRef.current);
      settingsCloseTimerRef.current = null;
    }
    settingsVisibleRef.current = true;
    setSettingsClosing(false);
    setSettingsOpen(true);
    window.requestAnimationFrame(() => {
      settingsBodyRef.current?.scrollTo({ top: 0 });
    });
  }

  function closeSettings() {
    if (!settingsVisibleRef.current) return;
    // Release the focus trap now. Only the noninteractive visual layer fades out.
    settingsVisibleRef.current = false;
    setSettingsOpen(false);
    if (!preferencesRef.current.animations || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    setSettingsClosing(true);
    settingsCloseTimerRef.current = window.setTimeout(() => {
      setSettingsClosing(false);
      settingsCloseTimerRef.current = null;
    }, 260);
  }

  function openCommand(fromKeyboard = false) {
    keyboardPalette.current = fromKeyboard;
    setCommandQuery("");
    setCommandOpen(true);
  }

  function closeCommand() {
    setCommandOpen(false);
  }

  function updateDraft(patch: Partial<ProfileDraft>, resetBrowser = false) {
    profileDraftRevision.current++;
    if (profileSshError && ("mode" in patch || profileSshError.field in patch)) setProfileSshError(null);
    setDraft(current => {
      const next = { ...current, ...patch };
      if (endpointKey(current) !== endpointKey(next)) delete next.password;
      return next;
    });
    if (resetBrowser) {
      resetDirectoryBrowser();
    }
  }

  async function loadDirectories(button: HTMLButtonElement, pathOverride?: string) {
    if (button === directoryPendingButton.current || button.getAttribute("aria-disabled") === "true") return;
    const targetPath = (pathOverride ?? draft.projectPath).trim() ||
      (draft.mode === "local" ? "~" : "/var/www");

    if (draft.mode === "ssh" && !draft.sshTarget.trim()) {
      setDirectoryError("Сначала укажите сервер.");
      return;
    }

    const request = ++directoryRequest.current;
    directoryPendingButton.current = button;
    setDirectoryLoading(true);
    setDirectoryError("");

    try {
      const response = await fetch("/api/directories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: draft.mode,
          sshTarget: draft.sshTarget,
          port: draft.port,
          identityFile: draft.identityFile,
          projectPath: draft.projectPath,
          path: targetPath,
          profileId: editingSameEndpoint ? editingProfile.id : undefined,
          password: draft.mode === "ssh" ? draft.password || (editingSameEndpoint ? sessionPasswords[editingProfile.id] : undefined) : undefined
        })
      });
      const data = (await response.json()) as {
        listing?: DirectoryListing;
        error?: string;
      };
      if (request !== directoryRequest.current) return;
      if (!response.ok || !data.listing) {
        throw new Error(data.error || "Не удалось открыть папку.");
      }
      if (button.ownerDocument.activeElement === button) directoryFocusAfterLoad.current = button;
      setDirectoryListing(data.listing);
    } catch (directoryLoadError) {
      if (request !== directoryRequest.current) return;
      setDirectoryError(
        directoryLoadError instanceof Error
          ? directoryLoadError.message
          : "Не удалось открыть папку."
      );
    } finally {
      if (request === directoryRequest.current) {
        directoryPendingButton.current = null;
        setDirectoryLoading(false);
      }
    }
  }

  function setHistoryPagePending(pending: boolean) {
    olderPendingRef.current = pending;
    setOlderPending(pending);
  }

  function moveFocusOffEarlierButton() {
    const button = historyEarlierRef.current;
    const transcript = transcriptRef.current;
    if (button && transcript?.ownerDocument.activeElement === button) transcript.focus({ preventScroll: true });
  }

  function resetHistoryView() {
    // Reconnect clears the pending button before the same chat is read again.
    moveFocusOffEarlierButton();
    viewId.current = ++viewSequence.current;
    setHistoryFailed(false);
    setHistoryError("");
    setOlderCursor(null);
    setHistoryPagePending(false);
    setLoadingThreadId("");
    prependAnchor.current = null;
    followingRef.current = true;
    setFollowingOutput(true);
  }

  function loadOlderHistory() {
    if (!activeThread || !olderCursor || olderPendingRef.current || connectionRef.current !== "connected" ||
        wsRef.current?.readyState !== WebSocket.OPEN) return;
    setHistoryPagePending(true);
    send({ type: "olderTurns", threadId: activeThread.id, cursor: olderCursor, viewId: viewId.current });
  }

  function send(payload: { type: string; [key: string]: unknown }) {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      if (payload.password && typeof payload.profileId === "string") {
        payload = { ...payload, passwordEndpoint: temporarySecretsRef.current[payload.profileId]?.endpoint };
      }
      if (["readThread", "newThread", "resumeThread"].includes(payload.type)) {
        viewId.current = ++viewSequence.current;
        payload = { ...payload, viewId: viewId.current };
        if (payload.type === "newThread") {
          pendingCreation.current = { viewId: viewId.current, profileId: selectedProfileIdRef.current };
          setCreatingChat(true);
        }
        if (payload.type !== "readThread") payload.model = turnSettingsRef.current.model;
      } else if (payload.type === "listThreads") {
        payload = { archived: showArchivedThreads, ...payload, viewId: ++listId.current };
        const scope = { term: String(payload.searchTerm ?? ""), archived: Boolean(payload.archived) };
        if (scope.term !== listScope.current?.term || scope.archived !== listScope.current?.archived) {
          setThreads([]);
        }
        listScope.current = scope;
        setListStatus({ phase: "loading" });
        if (!payload.searchTerm) indexRequest.current = listId.current;
      }
      wsRef.current.send(JSON.stringify(payload));
    } else {
      setError("WebSocket не подключен.");
    }
  }

  function addLog(line: string) {
    const stamp = logFormatter.format(Date.now());
    // Keep existing rows mounted so the browser can anchor the reading position.
    const entry = { id: ++logSequence.current, text: `${stamp} · ${line}`.trim() };
    setLogs((current) => [entry, ...current].slice(0, 80));
  }

  function buildErrorReport(reason: string) {
    const profile = selectedProfileRef.current;
    return [
      "Codex Remote error report",
      `version=${appVersion}`,
      `time=${new Date().toISOString()}`,
      `connection=${connectionRef.current}`,
      `codexStatus=${codexStatus || "empty"}`,
      `error=${reason || "empty"}`,
      `profile=${profile ? `${profile.name} ${profile.mode} ${profile.sshTarget || "local"} ${profile.projectPath}` : "none"}`,
      `thread=${activeThreadRef.current?.id || "none"}`,
      "",
      "recent events:",
      ...(logs.length ? logs.slice(0, 30).map(entry => entry.text) : ["none"])
    ].join("\n");
  }

  async function copyErrorReport(reason = historyError ? friendlyErrorMessage(historyError) : error) {
    await navigator.clipboard.writeText(buildErrorReport(reason));
    addLog("Диагностический отчет скопирован");
  }

  function projectApiBody(extra: Record<string, unknown> = {}) {
    const profileId = selectedProfileIdRef.current;
    return {
      profileId,
      password: profileId ? sessionPasswordsRef.current[profileId] || undefined : undefined,
      passwordEndpoint: temporarySecretsRef.current[profileId]?.endpoint,
      ...extra
    };
  }

  function publishSecretStatus(result: SecretStoreStatus) {
    secretCheckRef.current = null;
    setSecretState({ phase: "ready", result });
  }

  async function loadSecretStatus(source: "startup" | "manual" | "endpoint-change" = "startup") {
    // A check begun before changing the endpoint cannot confirm the new one.
    if (secretCheckRef.current && source !== "endpoint-change") return;
    const request = Symbol();
    secretCheckRef.current = request;
    setSecretState({ phase: "loading" });
    try {
      const response = await fetch("/api/secrets", { signal: AbortSignal.timeout(15000) });
      const data = (await response.json()) as { secrets?: SecretStoreStatus } | null;
      const result = data?.secrets;
      if (!response.ok || typeof result?.available !== "boolean" || !Array.isArray(result.storedProfileIds)) {
        throw new Error(secretStatusCheckFailed);
      }
      if (secretCheckRef.current !== request) return;
      publishSecretStatus(result);
      if (source === "manual") addLog("Статус хранилища паролей обновлён.");
    } catch {
      if (secretCheckRef.current !== request) return;
      secretCheckRef.current = null;
      setSecretState({ phase: "failed" });
      addLog(secretStatusCheckFailed);
    }
  }

  function keepTemporaryPassword(profile: CodexProfile, value?: string) {
    setTemporarySecrets(current => {
      if (!value && !current[profile.id]) return current;
      const next = { ...current };
      if (value) next[profile.id] = { endpoint: endpointKey(profile), value };
      else delete next[profile.id];
      return next;
    });
  }

  async function storeEnteredPassword(profile: CodexProfile, password: string) {
    const response = await fetch(`/api/secrets/${encodeURIComponent(profile.id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": JSON.stringify(profile.updatedAt) },
      body: JSON.stringify({ password })
    });
    if (response.status === 404 || response.status === 412) return false;
    if (!response.ok) throw new Error("Не удалось записать пароль в защищённое хранилище.");
    const data = await response.json() as { secrets: SecretStoreStatus };
    if (!data.secrets?.storedProfileIds.includes(profile.id)) throw new Error("Запись пароля не подтверждена.");
    publishSecretStatus(data.secrets);
    keepTemporaryPassword(profile);
    return true;
  }

  async function saveCurrentSecret() {
    const profileId = selectedProfileIdRef.current;
    const password = profileId ? sessionPasswordsRef.current[profileId] : "";
    const profile = profiles.find(item => item.id === profileId);
    if (profile?.mode !== "ssh" || !password) {
      setError("Введите пароль подключения, чтобы сохранить его безопасно.");
      return;
    }
    try {
      if (!await storeEnteredPassword(profile, password)) {
        keepTemporaryPassword(profile);
        await loadProfiles();
        throw new Error("Проект изменился в другом окне. Введите пароль для актуального подключения.");
      }
      addLog("Пароль сохранен в безопасном хранилище");
    } catch (secretError) {
      setError(secretError instanceof Error ? secretError.message : "Не удалось сохранить пароль.");
    }
  }

  async function deleteCurrentSecret() {
    const profileId = selectedProfileIdRef.current;
    if (!profileId) return;
    try {
      const response = await fetch(`/api/secrets/${encodeURIComponent(profileId)}`, {
        method: "DELETE"
      });
      const data = (await response.json()) as { secrets?: SecretStoreStatus; error?: string };
      if (!response.ok || !data.secrets) {
        throw new Error(data.error || "Не удалось удалить пароль.");
      }
      publishSecretStatus(data.secrets);
      const profile = profiles.find(item => item.id === profileId);
      if (profile) keepTemporaryPassword(profile);
      addLog("Сохраненный пароль удален");
    } catch (secretError) {
      setError(secretError instanceof Error ? secretError.message : "Не удалось удалить пароль.");
    }
  }

  async function checkAppUpdate() {
    const channel = preferencesRef.current.appUpdateChannel;
    if (pendingUpdateChecks.current.has(channel)) return;
    pendingUpdateChecks.current.add(channel);
    const publish = (next: AppUpdatePanelState) => setAppUpdates(current => ({ ...current, [channel]: next }));
    publish({ loading: true });
    try {
      const response = await fetch(`/api/app-update?channel=${channel}`);
      const data = (await response.json()) as { update?: AppUpdateStatus; error?: string };
      if (!response.ok || !data.update || data.update.error) {
        throw new Error(data.update?.error || data.error || "Не удалось проверить обновление приложения.");
      }
      publish({ loading: false, result: data.update });
      addLog(`${channel}: ${data.update.updateAvailable ? `доступна версия ${data.update.latest}` : "приложение актуально"}`);
    } catch (updateError) {
      publish({
        loading: false,
        error: updateError instanceof Error ? updateError.message : "Не удалось проверить обновление приложения."
      });
    } finally {
      pendingUpdateChecks.current.delete(channel);
    }
  }

  function closeFilePanel() {
    fileRequests.current.preview++;
    fileRequests.current.names++;
    const contentRevision = ++fileRequests.current.contents;
    setFilePanel({ open: false, loading: false, contentRevision });
  }

  function editFileSearch(kind: "names" | "contents", text: string) {
    const revision = ++fileRequests.current[kind];
    setFilePanel(current => kind === "names"
      ? { ...current, search: text, searchResults: undefined, searchLoading: false, error: undefined }
      : reviseFileContentQuery(current, text, revision));
  }

  function clearFileSearch(kind: "names" | "contents") {
    // The clear button will unmount, so transfer focus while it is still present.
    fileSearchInput.current?.focus({ preventScroll: true });
    editFileSearch(kind, "");
  }

  async function loadProjectTree(pathValue: string) {
    if (!selectedProfileIdRef.current) {
      setProfileOpen(true);
      return;
    }
    const targetPath = pathValue || ".";
    const ticket = ++fileRequests.current.preview;
    setFilePanel((current) => ({ ...current, open: true, loading: true, file: undefined, selectedMatch: undefined, error: undefined }));
    try {
      const response = await fetch("/api/project/tree", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectApiBody({ path: targetPath }))
      });
      const data = (await response.json()) as { listing?: ProjectFileListing; error?: string };
      if (ticket !== fileRequests.current.preview) return;
      if (!response.ok || !data.listing) {
        throw new Error(data.error || "Не удалось открыть файлы проекта.");
      }
      setFilePanel((current) => ({
        ...current,
        loading: false,
        listing: data.listing,
        file: undefined
      }));
    } catch (treeError) {
      if (ticket !== fileRequests.current.preview) return;
      setFilePanel((current) => ({
        ...current,
        loading: false,
        error: treeError instanceof Error ? treeError.message : "Не удалось открыть файлы проекта."
      }));
    }
  }

  async function openProjectFile(pathValue: string, match?: ContentSearchMatch) {
    if (match && filePanel.contentRevision !== fileRequests.current.contents) return;
    const ticket = ++fileRequests.current.preview;
    const selection = match ? { match, queryRevision: filePanel.contentRevision } : undefined;
    setFilePanel(current => ({ ...current, loading: true, file: undefined, selectedMatch: selection, error: undefined }));
    const settle = (file?: ProjectFileContent, error?: string) => {
      if (ticket !== fileRequests.current.preview) return;
      setFilePanel(current => selection && selection.queryRevision !== current.contentRevision ? current : {
        ...current, loading: false, file, selectedMatch: file ? selection : undefined, error
      });
    };
    try {
      const response = await fetch("/api/project/file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectApiBody({ path: pathValue }))
      });
      const data = (await response.json()) as { file?: ProjectFileContent; error?: string };
      if (!response.ok || !data.file) {
        throw new Error(data.error || "Не удалось прочитать файл.");
      }
      settle(data.file);
    } catch (fileError) {
      settle(undefined, fileError instanceof Error ? fileError.message : "Не удалось прочитать файл.");
    }
  }

  function openFilePanel() {
    void loadProjectTree(".");
  }

  async function searchFilePanelContent(query = filePanel.contentQuery || "") {
    const ticket = ++fileRequests.current.contents;
    const cleanQuery = query.trim();
    setFilePanel(current => {
      const next = reviseFileContentQuery(current, cleanQuery, ticket);
      return cleanQuery ? { ...next, open: true, contentLoading: true } : next;
    });
    if (!cleanQuery) return;
    try {
      const response = await fetch("/api/project/search-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectApiBody({ query: cleanQuery }))
      });
      const data = (await response.json()) as { matches?: ContentSearchMatch[]; error?: string };
      if (ticket !== fileRequests.current.contents) return;
      if (!response.ok) {
        throw new Error(data.error || "Не удалось найти совпадения.");
      }
      setFilePanel((current) => ({ ...current, contentLoading: false, contentResults: data.matches || [] }));
    } catch (searchError) {
      if (ticket !== fileRequests.current.contents) return;
      setFilePanel((current) => ({
        ...current,
        contentLoading: false,
        error: searchError instanceof Error ? searchError.message : "Не удалось найти совпадения."
      }));
    }
  }

  async function searchFilePanel(query = filePanel.search || "") {
    const ticket = ++fileRequests.current.names;
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      setFilePanel((current) => ({ ...current, search: "", searchResults: undefined, searchLoading: false }));
      return;
    }
    setFilePanel((current) => ({ ...current, open: true, search: cleanQuery, searchLoading: true, error: undefined }));
    try {
      const response = await fetch("/api/project/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectApiBody({ query: cleanQuery }))
      });
      const data = (await response.json()) as { files?: FileSearchResult[]; error?: string };
      if (ticket !== fileRequests.current.names) return;
      if (!response.ok) {
        throw new Error(data.error || "Не удалось найти файлы.");
      }
      setFilePanel((current) => ({ ...current, searchLoading: false, searchResults: data.files || [] }));
    } catch (searchError) {
      if (ticket !== fileRequests.current.names) return;
      setFilePanel((current) => ({
        ...current,
        searchLoading: false,
        error: searchError instanceof Error ? searchError.message : "Не удалось найти файлы."
      }));
    }
  }

  function clearMcpStatus() {
    pendingMcpStatus.current = null;
    setMcpRuntimeStatus({ phase: "idle" });
  }

  async function refreshMcpPanel() {
    if (!selectedProfileIdRef.current) {
      setProfileOpen(true);
      return;
    }
    clearMcpStatus();
    const fallback = "Не удалось прочитать MCP.";
    await mcpPanel.load(async signal => {
      try {
        const response = await fetch("/api/codex/mcp", {
          method: "POST", signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(projectApiBody())
        });
        const data = (await response.json()) as { mcp?: McpStatus; error?: string };
        if (!response.ok || !data.mcp) throw new Error(data.error || fallback);
        return data.mcp;
      } finally {
        if (!signal.aborted && connectionRef.current === "connected" && wsRef.current?.readyState === WebSocket.OPEN) {
          const viewId = ++mcpSequence.current;
          pendingMcpStatus.current = { viewId, signal };
          setMcpRuntimeStatus({ phase: "loading" });
          send({ type: "mcpServerStatus", viewId });
        }
      }
    }, fallback);
  }

  function openMcpPanel() {
    void refreshMcpPanel();
  }

  function applyTaskTemplate(template: TaskTemplate) {
    pendingTemplate.current = { owner: composerKey, prompt: template.prompt };
    setTemplatesPanel({ open: false });
  }

  // Opening a picker is not a send: consume only its command token, never
  // its attachments or the user's text on the following line.
  function openTemplateCommand(raw: string) {
    const prefix = /^\s*\/templates?(?=\s|$)[ \t]*(?:\r?\n)?/i.exec(raw);
    if (!prefix) return false;
    setInput(raw.slice(prefix[0].length));
    setTemplatesPanel({ open: true });
    return true;
  }

  function applyFileMention(file: FileSearchResult) {
    mentions.choose("file", () => addMentionAttachment(file));
  }

  function applySkillMention(skill: SkillMetadata) {
    mentions.choose("skill", () => addSkillAttachment(skill));
  }

  async function openProjectDiff(files: FileSummary[] = []) {
    if (!selectedProfileIdRef.current) {
      setProfileOpen(true);
      return;
    }

    const cleanFiles = mergeFiles([], files);
    addLog(cleanFiles.length ? `Открываю diff: ${cleanFiles.length} файлов` : "Открываю diff проекта");
    const fallback = "Не удалось прочитать diff.";
    await diffPanel.load(async signal => {
      const response = await fetch("/api/project/diff", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectApiBody({ files: cleanFiles.map((file) => file.path) }))
      });
      const data = (await response.json()) as { diff?: ProjectDiff; error?: string };
      if (!response.ok || !data.diff || (data.diff.exitCode != null && data.diff.exitCode !== 0)) {
        throw new Error(data.error || fallback);
      }
      return data.diff;
    }, fallback, cleanFiles.length === 1 ? cleanFiles[0].path : cleanFiles.length ? `${cleanFiles.length} файлов` : "");
  }

  function openChangedFile(file: FileSummary) {
    void openProjectDiff([file]);
  }

  async function openProjectHealth() {
    if (!selectedProfileIdRef.current) {
      setProfileOpen(true);
      return;
    }

    addLog("Проверяю проект");
    const fallback = "Не удалось проверить проект.";
    await healthPanel.load(async signal => {
      const response = await fetch("/api/project/health", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectApiBody())
      });
      const data = (await response.json()) as { health?: ProjectHealth; error?: string };
      if (!response.ok || !data.health) {
        throw new Error(data.error || fallback);
      }
      return data.health;
    }, fallback);
  }

  function openProjectCommands(command = "") {
    commandRunner.open(command);
  }

  function runProjectCommand(command = commandRunner.command) {
    const target = projectApiBody();
    if (!selectedProfile || target.profileId !== selectedProfile.id) return;
    return commandRunner.run(command, async script => {
      addLog("Запущена команда проекта");
      const response = await fetch("/api/project/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...target, command: script })
      });
      const data = (await response.json()) as { result?: ProjectCommandResult; error?: string };
      if (!response.ok || !data.result) {
        throw new Error(data.error || "Команда не выполнилась.");
      }
      return data.result;
    });
  }

  function openTerminalDrawer() {
    setTerminalOpen(true);
    const profileId = selectedProfileIdRef.current;
    const previous = terminalSessionRef.current;
    if (connectionRef.current === "connected" && profileId && !(previous?.running && previous.profileId === profileId)) {
      const sessionId = `term-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const previousOutput = previous?.profileId === profileId && !previous.error ? `${previous.output}\n\x1b[0m` : "";
      setTerminalSession({ id: sessionId, profileId, output: previousOutput, discarded: 0, running: true });
      send({ type: "terminalOpen", sessionId });
    }
  }

  function hideTerminalDrawer() {
    const drawer = terminalDrawerRef.current;
    if (drawer?.contains(drawer.ownerDocument.activeElement)) {
      const editor = composerInputRef.current;
      (editor && !editor.disabled ? editor : commandsButtonRef.current)?.focus({ preventScroll: true });
    }
    setTerminalOpen(false);
  }

  function sendTerminalCommand(command: string, fromInput = false) {
    const live = terminalSessionRef.current;
    if (!live?.running || terminalSession?.id !== live.id || live.profileId !== selectedProfileIdRef.current ||
        connectionRef.current !== "connected" || !command.trim()) return;
    if (selectedProfile?.mode === "local") {
      setTerminalSession((current) =>
        current ? { ...current, output: `${current.output}$ ${command}\n` } : current
      );
    }
    send({ type: "terminalWrite", sessionId: terminalSession.id, data: `${command}\n` });
    terminalLine.record(command, fromInput);
  }

  function stopTerminalSession() {
    if (!terminalSession) return;
    send({ type: "terminalInterrupt", sessionId: terminalSession.id });
  }

  function closeTerminalSessionClient() {
    const live = terminalSessionRef.current;
    if (!live?.running) return;
    send({ type: "terminalClose", sessionId: live.id });
    setTerminalSession(null);
  }

  function remainingAttachmentSlots(owner = composerKey) {
    return Math.max(0, maxComposerAttachments - (attachmentDraftsRef.current[owner]?.length ?? 0));
  }

  function attachmentLimitNotice(names: string[]) {
    return names.length ? `Лимит: ${maxComposerAttachments} вложений. Не добавлены (${names.length}): ${names.join(", ")}.` : "";
  }

  function isComposerTextDrop(target: EventTarget, transfer: DataTransfer) {
    const editor = composerInputRef.current;
    return editor !== null && target === editor && !editor.disabled && transfer.types.includes("text/plain") &&
      !transfer.types.includes("Files") && !transfer.files.length;
  }

  function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length || connectionRef.current !== "connected") return;
    const importBatch = async (owner: () => string) => {
      const read: ComposerAttachment[] = [], failed: string[] = [], rejected: string[] = [];
      let index = 0;
      while (index < files.length && read.length < remainingAttachmentSlots(owner())) {
        const file = files[index++];
        try {
          const result = await buildAttachmentFromFile(file, selectedProfile?.mode === "local");
          if ("attachment" in result) read.push(result.attachment);
          else rejected.push(`${file.name} (${result.reason})`);
        }
        catch { failed.push(file.name); }
      }
      const accepted = read.slice(0, remainingAttachmentSlots(owner()));
      const skipped = [...read.slice(accepted.length), ...files.slice(index)].map(file => file.name);
      if (accepted.length) {
        changeAttachments(owner(), current => [...current, ...accepted]);
        addLog(`Добавлено вложений: ${accepted.length}`);
      }
      updateFileFeedback({ notice: [attachmentLimitNotice(skipped),
        rejected.length ? `Не добавлены: ${rejected.join(", ")}.` : "",
        failed.length ? `Не удалось прочитать: ${failed.join(", ")}.` : ""].filter(Boolean).join(" ") }, owner());
    };
    // Queue picks in selection order within a draft, never behind another chat.
    updateFileFeedback({ reading: true });
    fileImportQueues.run(composerKey, importBatch, owner => updateFileFeedback({ reading: false }, owner));
  }

  function removeAttachment(id: string, button: HTMLButtonElement) {
    if (document.activeElement === button) {
      const chip = button.closest(".attachment-chip");
      const neighbor = chip?.nextElementSibling ?? chip?.previousElementSibling;
      const target = neighbor instanceof HTMLButtonElement ? neighbor : neighbor?.querySelector<HTMLButtonElement>(".attachment-remove");
      (target ?? composerInputRef.current)?.focus({ preventScroll: true });
    }
    setAttachments((current) => current.filter((attachment) => attachment.id !== id));
  }

  function addReferenceAttachment(attachment: ComposerAttachment) {
    if (!remainingAttachmentSlots()) {
      updateFileFeedback({ notice: attachmentLimitNotice([attachment.name]) });
      return false;
    }
    updateFileFeedback({ notice: "" });
    setAttachments(current => [...current, attachment]);
    return true;
  }

  function addMentionAttachment(file: FileSearchResult) {
    // Use the current owner rather than the last render: a repeated press
    // may arrive before the panel has rendered its confirmation.
    if (hasFileMention(attachmentDraftsRef.current[composerKey] ?? [], file.path)) {
      updateFileFeedback({ notice: `Файл уже в черновике: ${file.path}.` });
      return true;
    }
    return addReferenceAttachment({
      id: `mention-${Date.now()}-${file.path}`,
      name: file.label || file.path.split("/").pop() || file.path,
      kind: "mention",
      path: file.path
    });
  }

  function addSkillAttachment(skill: SkillMetadata) {
    return addReferenceAttachment({
      id: `skill-${Date.now()}-${skill.name}`,
      name: skill.name,
      kind: "skill",
      path: skill.path
    });
  }

  function resetTaskCollectors() {
    setLatestPlan(null);
    setPlanExpanded(false);
    taskCommandsRef.current = [];
    taskFilesRef.current = [];
    setLastTaskSummary(null);
  }

  function clearTaskStop() {
    pendingInterrupt.current = null;
    deferredStop.current = "";
    setTaskStopping(false);
  }

  function clearActiveTaskIdentity() {
    activeReview.current = null;
    activeTaskIdentityRef.current = {};
    clearTaskStop();
  }

  function mergeAndSetTaskTokens(value: unknown) {
    const next = mergeTokenStats(taskTokensRef.current, extractTokenStats(value));
    taskTokensRef.current = next;
    setTaskTokens(next);
  }

  function startTaskMetrics() {
    const now = Date.now();
    taskStartedAtRef.current = now;
    taskTokensRef.current = null;
    setTaskStartedAt(now);
    setTaskCompletedAt(null);
    setTaskTokens(null);
    return now;
  }

  async function createTaskCheckpoint(profileId: string, label: string, workspaceTaskId: string) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch("/api/project/checkpoint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId,
          password: sessionPasswordsRef.current[profileId] || undefined,
          label
        }),
        signal: controller.signal
      });
      const data = await response.json() as {
        checkpoint?: WorkspaceTaskRecord["checkpoint"];
        error?: string;
      };
      if (!response.ok || !data.checkpoint) {
        throw new Error(data.error || "Не удалось создать контрольную точку.");
      }
      updateWorkspaceTask(workspaceTaskId, { checkpoint: data.checkpoint });
      addLog(`Контрольная точка ${data.checkpoint.commit.slice(0, 7)} создана`);
    } catch (checkpointError) {
      const message = checkpointError instanceof DOMException && checkpointError.name === "AbortError"
        ? "превышено время ожидания"
        : checkpointError instanceof Error
          ? checkpointError.message
          : "неизвестная ошибка";
      addLog(`Контрольная точка пропущена: ${message}`);
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function startTask(
    text: string,
    inputItems: UserInput[] = [],
    taskAttachments: ComposerAttachment[] = [],
    workspaceTaskId = `task-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    settings: TurnModelOptions = turnSettingsRef.current
  ) {
    if ((!text.trim() && inputItems.length === 0) || connectionRef.current !== "connected") return;

    const profileId = selectedProfileIdRef.current;
    const chat = workspaceTaskChatContext(profileId, activeThreadRef.current);
    const { threadId } = chat;
    const outgoing = { chatKey: workspaceChatKey(profileId, threadId ?? "new"), text, attachments: taskAttachments, phase: "checkpoint" as const };
    pendingSends.current.set(workspaceTaskId, outgoing);
    const title = previewText(text || attachmentSummary(taskAttachments) || "Вложения");
    activeWorkspaceTaskIdRef.current = workspaceTaskId;
    upsertWorkspaceTask({
      id: workspaceTaskId,
      profileId,
      ...chat,
      title,
      path: selectedProfileRef.current?.projectPath,
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      startedAt: Date.now(),
      unread: false
    });
    resetTaskCollectors();
    activeTaskIdentityRef.current = { threadId };
    setError("");
    setBusy(true);
    const startedAt = startTaskMetrics();
    setTaskActivity("Создаю контрольную точку");
    writeStoredActiveTask({
      profileId,
      threadId,
      title,
      startedAt
    });
    setRecoveryTask(readStoredActiveTask());
    setMessages((current) => [
      ...current,
      {
        id: `local-${workspaceTaskId}`,
        role: "user",
        text: [
          text,
          taskAttachments.length ? `\n\nВложения: ${attachmentSummary(taskAttachments)}` : ""
        ].filter(Boolean).join("")
      }
    ]);
    const dispatchTask = () => {
      // A local Stop can win while the checkpoint is in flight. Its late
      // response must not revive the task or touch a subsequent queue item.
      if (!pendingSends.current.has(workspaceTaskId)) return;
      if (connectionRef.current !== "connected" || wantedProfile.current !== profileId ||
          activeWorkspaceTaskIdRef.current !== workspaceTaskId) {
        cancelCheckpoint(workspaceTaskId);
        return;
      }
      setTaskActivity("Отправляю задачу");
      pendingSends.current.set(workspaceTaskId, { ...outgoing, phase: "sent" });
      send({
        type: "sendMessage",
        clientTaskId: workspaceTaskId,
        threadId,
        text,
        input: inputItems,
        ...settings
      });
    };
    if (profileId) {
      void createTaskCheckpoint(profileId, title, workspaceTaskId).finally(dispatchTask);
    } else {
      dispatchTask();
    }
  }

  function enqueueTask(text: string, inputItems: UserInput[] = [], taskAttachments: ComposerAttachment[] = []) {
    if (!text.trim() && inputItems.length === 0) return;
    const workspaceTaskId = `task-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const title = previewText(text || attachmentSummary(taskAttachments) || "Вложения");
    replaceQueue([
      ...taskQueueRef.current,
      {
        id: workspaceTaskId,
        chatKey: workspaceChatKey(selectedProfileIdRef.current, activeThreadRef.current?.id ?? "new"),
        workspaceTaskId,
        settings: turnSettingsRef.current,
        text,
        input: inputItems,
        attachments: taskAttachments,
        createdAt: Date.now()
      }
    ]);
    upsertWorkspaceTask({
      id: workspaceTaskId,
      profileId: selectedProfileIdRef.current,
      ...workspaceTaskChatContext(selectedProfileIdRef.current, activeThreadRef.current),
      title,
      path: selectedProfileRef.current?.projectPath,
      status: "waiting",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      unread: false
    });
    addLog("Задача добавлена в очередь");
  }

  function runNextQueuedTask() {
    const [next] = taskQueueRef.current;
    if (!next) return;
    if (connectionRef.current !== "connected" ||
        next.chatKey !== workspaceChatKey(selectedProfileIdRef.current, activeThreadRef.current?.id ?? "new")) {
      clearQueuedContext();
      return;
    }
    replaceQueue(taskQueueRef.current.slice(1));
    startTask(next.text, next.input ?? [], next.attachments ?? [], next.workspaceTaskId, next.settings);
  }

  function restoreOutgoing(chatKey: string, text: string, files: ComposerAttachment[] = []) {
    if (files.length) changeAttachments(chatKey, current => [...files, ...current]);
    if (!text) return;
    const prepend = (current: string) => current ? text + "\n\n" + current : text;
    setWorkspaceState(current => ({ ...current, drafts: { ...current.drafts, [chatKey]: {
      text: prepend(current.drafts[chatKey]?.text || ""), updatedAt: Date.now()
    } } }));
    if (chatKey === workspaceChatKey(selectedProfileIdRef.current, activeThreadRef.current?.id ?? "new")) setInput(prepend);
  }

  function cancelCheckpoint(id: string) {
    const outgoing = pendingSends.current.get(id);
    if (outgoing?.phase !== "checkpoint") return false;
    pendingSends.current.delete(id);
    restoreOutgoing(outgoing.chatKey, outgoing.text, outgoing.attachments);
    setMessages(current => current.filter(item => item.id !== `local-${id}`));
    updateWorkspaceTask(id, { status: "interrupted", unread: false, completedAt: Date.now(), summary: "Не отправлено. Возвращено в черновик." });
    if (id === activeWorkspaceTaskIdRef.current) {
      activeWorkspaceTaskIdRef.current = "";
      clearActiveTaskIdentity();
      setBusy(false);
      writeStoredActiveTask(null);
      setRecoveryTask(null);
    }
    return true;
  }

  function stopCurrentTask() {
    if (pendingInterrupt.current) return;
    const id = activeWorkspaceTaskIdRef.current;
    if (cancelCheckpoint(id)) {
      runNextQueuedTask();
      return;
    }
    if (connectionRef.current !== "connected" || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const { threadId, turnId } = activeTaskIdentityRef.current;
    if (threadId && turnId) {
      deferredStop.current = "";
      const requestId = ++viewSequence.current;
      pendingInterrupt.current = { viewId: requestId, threadId, turnId };
      setError(current => typeof current !== "string" && current.operation === "interrupt" &&
        current.threadId === threadId && current.turnId === turnId ? "" : current);
      // An acknowledgement leaves Stop pending. Only the matching terminal
      // event or a refusal ends the wait, while progress still updates below it.
      send({ type: "interrupt", threadId, expectedTurnId: turnId, viewId: requestId });
    } else {
      deferredStop.current = id || (compaction.pending.current ? "compact:" + compaction.pending.current.viewId : "");
      if (!deferredStop.current) return;
    }
    setTaskStopping(true);
  }

  function scheduleReconnect(reason: string) {
    if (manualDisconnectRef.current || isReconnectPaused) return;
    const profileId = selectedProfileIdRef.current;
    if (!profileId || reconnectAttempt >= 5) return;
    const nextAttempt = reconnectAttempt + 1;
    setReconnectAttempt(nextAttempt);
    addLog(`${reason}. Переподключение ${nextAttempt}/5`);
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
    }
    reconnectTimerRef.current = window.setTimeout(() => {
      connectProject(profileId, "retry");
    }, Math.min(1000 + nextAttempt * 1000, 6000));
  }

  function stopReconnect() {
    setReconnectPaused(true);
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }

  function handleServerMessage(message: ServerMessage) {
    if (message.type === "connection") {
      if (message.viewId !== undefined && message.viewId !== connectionView.current) return;
      if (message.status !== "idle" && !wantedProfile.current) return;
      const connectingProfile = message.status === "connecting" ? message.profile : undefined;
      if (connectingProfile && connectingProfile.id === wantedProfile.current) {
        setProfiles(current => current.map(profile => profile.id === connectingProfile.id &&
          profile.updatedAt <= connectingProfile.updatedAt ? connectingProfile : profile));
      }
      if (message.status === "idle") finishCreation();
      if (message.status !== "connecting") setRecoveringTransport(false);
      if (message.status === "idle") setApprovalRequests([]);
      const previousConnection = connectionRef.current;
      if (previousConnection === "connecting" && message.status !== "connecting") {
        rememberConnectionFocus(welcomeConnectionButtonRef.current);
      }
      if (message.status === "idle" && previousConnection === "connected") leaveTaskConnection();
      setConnection(message.status);
      connectionRef.current = message.status;
      setCodexStatus(message.status);
      addLog(
        message.status === "connected"
          ? `Подключено: ${message.profile ? projectTitleOf(message.profile) : "проект"}`
          : message.status === "connecting"
            ? "Подключение к проекту"
            : "Соединение закрыто"
      );
      if (message.status !== "connected") {
        setLoadingThreadId("");
        setAccountRateLimits(null);
        clearMcpStatus();
        skillCatalog.reset();
        setTerminalSession(null);
      }
      if (message.status === "connected") {
        manualDisconnectRef.current = false;
        setReconnectAttempt(0);
        setReconnectPaused(false);
        if (reconnectTimerRef.current) {
          window.clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
      }
      if (
        message.status === "idle" &&
        (previousConnection === "connected" || (previousConnection === "connecting" && reconnectAttempt > 0)) &&
        !manualDisconnectRef.current
      ) {
        scheduleReconnect("Соединение потеряно");
      }
      if (
        message.status === "connected" &&
        message.profile?.id &&
        preferencesRef.current.autoCheckUpdates
      ) {
        send({
          type: "checkCodexCli",
          profileId: message.profile.id,
          password: sessionPasswordsRef.current[message.profile.id] || undefined
        });
      }
      return;
    }

    if (message.type === "codexStatus") {
      if (message.viewId !== undefined && message.viewId !== connectionView.current) return;
      setCodexStatus(message.status);
      return;
    }

    if (message.type === "codexCli") {
      setCliPhase(message.phase);
      if (message.phase === "checked") addLog("Проверка Codex CLI завершена");
      if (message.phase === "updated") addLog("Установка/обновление Codex CLI завершено");
      if (message.profileId) {
        setCliProfileId(message.profileId);
      }
      if (message.result) {
        setCliStatus(message.result);
      }
      return;
    }

    if (message.type === "models") {
      if (message.result.data.length > 0) {
        const popover = composerSettingsPopoverRef.current;
        const focused = popover?.ownerDocument.activeElement;
        composerCatalogFocus.current = focused instanceof HTMLButtonElement &&
          focused.classList.contains("popover-option") && popover?.contains(focused)
          ? { option: focused, section: focused.closest(".popover-section") }
          : null;
        setAvailableModels(message.result.data);
        addLog(`Получен каталог моделей: ${message.result.data.length}`);
      }
      if (message.error) {
        addLog(`Каталог моделей недоступен: ${friendlyErrorMessage(message.error)}`);
      }
      return;
    }

    if (message.type === "accountRateLimits") {
      setAccountRateLimits(message.result);
      return;
    }

    if (message.type === "skills") {
      if (skillCatalog.receive(selectedProfileIdRef.current, message.viewId, message.result) && message.error)
        addLog(`Список навыков недоступен: ${friendlyErrorMessage(message.error)}`);
      return;
    }

    if (message.type === "mcpServerStatus") {
      const request = pendingMcpStatus.current;
      if (!request || request.signal.aborted || message.viewId !== request.viewId) return;
      pendingMcpStatus.current = null;
      setMcpRuntimeStatus(message.result && !message.error
        ? { phase: "ready", result: message.result }
        : { phase: "failed" });
      return;
    }

    if (message.type === "terminalOutput") {
      setTerminalSession((current) => {
        if (!current || current.id !== message.sessionId) return current;
        const visible = terminalOutputFilter.current?.push(message.data);
        if (!visible) return current;
        const next = current.output + visible;
        const discarded = Math.max(0, next.length - 200_000);
        return { ...current, output: discarded ? next.slice(discarded) : next, discarded: current.discarded + discarded };
      });
      return;
    }

    if (message.type === "terminalExit") {
      setTerminalSession((current) => {
        if (!current || current.id !== message.sessionId) return current;
        return { ...current, running: false, output: `${current.output}\n[процесс завершен, код ${message.code ?? "?"}]\n` };
      });
      return;
    }

    if (message.type === "terminalError") {
      setTerminalSession((current) => {
        if (!current || current.id !== message.sessionId) return current;
        return { ...current, running: false, error: message.message };
      });
      return;
    }

    if (message.type === "threads") {
      if (message.viewId === indexRequest.current) setSearchIndex(message.result.data || []);
      if (message.viewId !== undefined && message.viewId !== listId.current) return;
      const nextThreads = message.result.data || [];
      setListStatus({ phase: "ready" });
      setThreads(nextThreads);
      rememberWorkspaceTaskChatNames(selectedProfileIdRef.current, nextThreads);
      setActiveThread((current) => {
        if (!current) return current;
        const refreshed = nextThreads.find((thread) => thread.id === current.id);
        return refreshed ? { ...current, ...refreshed, turns: current.turns } : current;
      });
      addLog(`Прочитано чатов: ${message.result.data?.length ?? 0}`);
      return;
    }

    if (message.type === "thread") {
      const request = pendingFork.current;
      const forked = request !== null && request.id === message.viewId;
      if (forked) {
        pendingFork.current = null;
        if (request.profileId !== selectedProfileIdRef.current) return;
        if (!message.result.thread?.id) {
          setForkNotice({ phase: "failed", source: request.source, reason: "Сервер не вернул созданный чат." });
          return;
        }
        if (viewId.current !== request.originView || runtimeBusy || activeWorkspaceTaskIdRef.current) {
          // The copy exists even after the reader navigates elsewhere. Keep a
          // lightweight link without injecting unrelated rows into a search.
          const { turns: _history, ...copy } = message.result.thread;
          if (!listScope.current?.archived && !listScope.current?.term.trim()) {
            setThreads(current => [copy, ...current.filter(t => t.id !== copy.id)]);
          }
          setForkNotice({ phase: "created", source: request.source, copy });
          return;
        }
        setForkNotice(null);
        resetHistoryView();
      }
      const creation = pendingCreation.current;
      const created = creation !== null && creation.viewId === message.viewId;
      if (created) {
        finishCreation();
        adoptCreatedDraft(creation.profileId, message.result.thread.id);
      }
      if (!forked && message.viewId !== undefined && message.viewId !== viewId.current) return;
      rememberWorkspaceTaskChatNames(selectedProfileIdRef.current, [message.result.thread]);
      setHistoryFailed(false);
      setHistoryError("");
      setHistoryPagePending(false);
      setOlderCursor(message.result.nextCursor || null);
      setActiveThread(message.result.thread);
      setMessages(threadToMessages(message.result.thread));
      if (forked || (!created && activeThreadRef.current && activeThreadRef.current.id !== message.result.thread.id)) {
        setInput(workspaceDraft(selectedProfileIdRef.current, message.result.thread.id));
      }
      setLoadingThreadId("");
      setOpenStepGroups({});
      if (!compaction.pending.current && !activeWorkspaceTaskIdRef.current && !activeTaskIdentityRef.current.turnId) {
        setBusy(false);
        clearActiveTaskIdentity();
      }
      addLog(`Открыт чат: ${displayTitleOf(message.result.thread, threadMetadata[message.result.thread.id])}`);
      setThreads((current) => {
        const exists = current.some((thread) => thread.id === message.result.thread.id);
        if (exists) {
          return current.map((thread) =>
            thread.id === message.result.thread.id
              ? { ...thread, ...message.result.thread, turns: thread.turns }
              : thread
          );
        }
        // A successful read proves a chat exists, not that it belongs in
        // the current list (archived chats are readable from task cards).
        if ((!created && !forked) || listScope.current?.term.trim() || listScope.current?.archived) return current;
        const { turns: _history, ...summary } = message.result.thread;
        return [summary, ...current];
      });
      return;
    }

    if (message.type === "olderTurns") {
      const current = activeThreadRef.current;
      if (message.viewId !== viewId.current || current?.id !== message.threadId) return;
      setHistoryError("");
      const earlier = threadToMessages({ ...current, turns: message.result.turns });
      const transcript = transcriptRef.current;
      const anchor = transcript?.querySelector(".turn-group");
      if (anchor) prependAnchor.current = { element: anchor, viewportTop: anchor.getBoundingClientRect().top };
      if (olderPendingRef.current) moveFocusOffEarlierButton();
      setMessages((items) => {
        const present = new Set(items.map((m) => m.id));
        return [...earlier.filter((m) => !present.has(m.id)), ...items];
      });
      setOlderCursor(message.result.nextCursor);
      setHistoryPagePending(false);
      return;
    }

    if (message.type === "threadDeleted") {
      if (message.archiveError) {
        setError({ operation: "archiveThread", threadId: message.threadId,
          text: "Не удалось архивировать чат. " + friendlyErrorMessage(message.archiveError) });
        return;
      }
      const operation = message.archived ? "archiveThread" : message.restored ? "unarchiveThread" : null;
      if (!operation && !deletions.settle(message.threadId, message.viewId)) return;
      if (!message.restored) rememberProjectThread(selectedProfileIdRef.current, null, message.threadId);
      if (operation) {
        moveFocusOffRemovedThreadRow(message.threadId);
        setError(current => typeof current !== "string" &&
          current.operation === operation && current.threadId === message.threadId ? "" : current);
      }
      setSearchIndex(current => current.filter(t => t.id !== message.threadId));
      setThreads(current => current.filter(t => t.id !== message.threadId));
      if (activeThreadRef.current?.id === message.threadId) {
        resetHistoryView();
        clearQueuedContext();
        setActiveThread(null);
        setMessages([]);
        setInput(workspaceDraft(selectedProfileIdRef.current));
      }
      addLog(message.archived ? "Чат архивирован" : message.restored ? "Чат восстановлен" : "Чат удалён");
      refreshThreads(searchRef.current);
      return;
    }

    if (message.type === "turn") {
      // thread/compact/start replies with {}. The ack is not a new turn and
      // may even arrive after completion. Ownership comes from the gesture.
      if (!message.clientTaskId && !message.result?.turn?.id) return;
      if (message.clientTaskId) {
        pendingSends.current.delete(message.clientTaskId);
        if (message.clientTaskId !== activeWorkspaceTaskIdRef.current) return;
      }
      activeTaskIdentityRef.current = mergeTurnIdentity(
        activeTaskIdentityRef.current,
        message.result
      );
      if (deferredStop.current && deferredStop.current === activeWorkspaceTaskIdRef.current) stopCurrentTask();
      setBusy(true);
      return;
    }

    if (message.type === "log") {
      addLog(message.line.trim());
      return;
    }

    if (message.type === "steered") {
      const sent = turnSteering.settle(message.viewId, { thread: message.threadId, turn: message.turnId });
      if (!sent) return;
      if (!sent.edited) {
        setWorkspaceState(current => current.drafts[sent.chat]?.text !== sent.text ? current : {
          ...current, drafts: { ...current.drafts, [sent.chat]: { text: "", updatedAt: Date.now() } }
        });
        if (composerKey === sent.chat) setInput(current => current === sent.text ? "" : current);
      }
      if (!sent.ended && activeTaskIdentityRef.current.threadId === sent.thread && activeTaskIdentityRef.current.turnId === sent.turn)
        setTaskActivity("Уточнение передано агенту");
      return;
    }

    if (message.type === "error") {
      if (message.operation === "interrupt") {
        const request = pendingInterrupt.current, active = activeTaskIdentityRef.current;
        if (!request || message.viewId !== request.viewId || request.threadId !== active.threadId || request.turnId !== active.turnId) return;
        clearTaskStop();
        const text = friendlyErrorMessage(message.message);
        setError({ operation: "interrupt", threadId: request.threadId, turnId: request.turnId, text });
        addLog(`Ошибка: ${message.message}`);
        notifyUser("Ошибка Codex Remote", text);
        return;
      }
      const connectionError = message.operation === "connect" || message.operation === "disconnect";
      if (connectionError && message.viewId !== undefined && message.viewId !== connectionView.current) return;
      if (message.operation === "compactThread") {
        if (compaction.reject(message.viewId, friendlyErrorMessage(message.message))) {
          clearQueuedContext();
          clearActiveTaskIdentity();
          setBusy(false);
        }
        return;
      }
      if (message.operation === "listSkills") {
        skillCatalog.receive(selectedProfileIdRef.current, message.viewId, null);
        return;
      }
      if (message.operation === "forkThread") {
        const request = pendingFork.current;
        if (request && request.id === message.viewId) {
          pendingFork.current = null;
          if (request.profileId === selectedProfileIdRef.current) {
            setForkNotice({ phase: "failed", source: request.source, reason: friendlyErrorMessage(message.message) });
          }
        }
        return;
      }
      if (message.operation === "newThread" && pendingCreation.current?.viewId === message.viewId) finishCreation();
      if (message.operation === "deleteThread") {
        deletions.settle(message.threadId, message.viewId, friendlyErrorMessage(message.message));
        return;
      }
      if (message.operation === "reviewStart" && (!activeReview.current || message.clientTaskId !== activeReview.current.id)) return;
      if (message.operation === "sendMessage" && message.clientTaskId) {
        const id = message.clientTaskId;
        const draft = pendingSends.current.get(id);
        pendingSends.current.delete(id);
        if (message.notSent && draft) {
          const summary = friendlyErrorMessage(message.message) + " Сообщение не отправлено и возвращено в черновик.";
          if (id === activeWorkspaceTaskIdRef.current) clearQueuedContext();
          restoreOutgoing(draft.chatKey, draft.text, draft.attachments);
          if (activeWorkspaceChatKey === draft.chatKey) {
            setMessages(current => current.filter(item => item.id !== `local-${id}`));
            setError(summary);
          }
          updateWorkspaceTask(id, { status: "failed", completedAt: Date.now(), summary, unread: true });
          if (id === activeWorkspaceTaskIdRef.current) {
            activeWorkspaceTaskIdRef.current = "";
            setBusy(false);
            clearActiveTaskIdentity();
            writeStoredActiveTask(null);
            setRecoveryTask(null);
          }
          return;
        }
        if (id !== activeWorkspaceTaskIdRef.current) return;
      }
      if (message.operation === "listThreads") {
        if (message.viewId === listId.current) setListStatus({ phase: "error", text: friendlyErrorMessage(message.message) });
        return;
      }
      if (message.operation === "steerTurn") {
        turnSteering.settle(message.viewId, { error: friendlyErrorMessage(message.message) });
        return;
      }
      if (message.viewId !== undefined && !connectionError) {
        if (message.viewId !== viewId.current) return;
        if (message.operation === "olderTurns") setHistoryPagePending(false);
        else {
          setLoadingThreadId("");
          setHistoryFailed(message.operation === "readThread");
        }
        if (message.operation === "readThread" || message.operation === "olderTurns" || message.operation === "newThread") {
          setHistoryError(message.message);
        } else {
          setError(friendlyErrorMessage(message.message));
        }
        return;
      }
      const text = friendlyErrorMessage(message.message);
      if (message.operation === "reviewStart" && activeReview.current) {
        const key = activeReview.current.key;
        setReviewErrors(old => ({ ...old, [key]: text }));
      } else if (message.threadId && (message.operation === "unarchiveThread" || message.operation === "archiveThread")) {
        setError({ operation: message.operation, threadId: message.threadId, text });
      } else {
        setError(text);
      }
      if (/Codex CLI не найден|Codex CLI повреждена|Missing optional dependency|Profile not found|auth/i.test(message.message)) {
        stopReconnect();
      }
      addLog(`Ошибка: ${message.message}`);
      notifyUser("Ошибка Codex Remote", friendlyErrorMessage(message.message));
      if (message.operation && !["sendMessage", "reviewStart"].includes(message.operation)) return;
      clearQueuedContext();
      if (activeWorkspaceTaskIdRef.current) {
        updateWorkspaceTask(activeWorkspaceTaskIdRef.current, {
          status: "failed",
          completedAt: Date.now(),
          summary: friendlyErrorMessage(message.message),
          unread: true
        });
        activeWorkspaceTaskIdRef.current = "";
      }
      setBusy(false);
      clearActiveTaskIdentity();
      setLoadingThreadId("");
      return;
    }

    if (message.type === "notification") {
      const notificationMethod = message.message.method;
      if (
        notificationMethod &&
        message.message.id !== undefined &&
        [
          "item/commandExecution/requestApproval",
          "item/fileChange/requestApproval",
          "item/permissions/requestApproval",
          mcpElicitationMethod
        ].includes(notificationMethod)
      ) {
        if (connectionRef.current === "idle") return;
        const request: ApprovalRequest = {
          requestId: message.message.id,
          method: notificationMethod,
          params: message.message.params,
          source: approvalSource(message.message.params)
        };
        setApprovalRequests((current) => {
          return current.some((item) => item.requestId === request.requestId)
            ? current
            : [...current, request];
        });
        notifyUser("Codex ждет решения", approvalTitle(notificationMethod));
        if (request.source.taskId) updateWorkspaceTask(request.source.taskId, {
          status: "waiting",
          summary: approvalTitle(notificationMethod),
          unread: true
        });
        return;
      }
      if (notificationMethod) {
        handleNotification(notificationMethod, message.message.params);
      }
    }
  }

  function approvalSource(params: unknown): ApprovalRequest["source"] {
    const request = parseTurnEvent(params), active = activeTaskIdentityRef.current;
    const profileId = selectedProfileIdRef.current;
    const matchesTurn = !!request.turnId && request.turnId === active.turnId &&
      (!request.threadId || request.threadId === active.threadId);
    const threadId = request.threadId ?? (matchesTurn ? active.threadId : undefined);
    const workspace = workspaceStateRef.current;
    const thread = threadId && (activeThread?.id === threadId ? activeThread :
      threads.find(t => t.id === threadId) ?? searchIndex.find(t => t.id === threadId));
    const tab = threadId && workspace.openTabs.find(t => t.profileId === profileId && t.threadId === threadId);
    const chat = threadId && (((thread || tab) && threadMetadata[threadId]?.title) ||
      (thread && (thread.name || thread.preview)) || (tab && tab.title) || threadId);
    const task = matchesTurn ? workspace.tasks.find(t => t.id === activeWorkspaceTaskIdRef.current &&
      t.profileId === profileId && (!t.threadId || t.threadId === threadId)) : undefined;
    return { projectPath: selectedProfile?.projectPath, threadId, chat, task: task?.title, taskId: task?.id, turnId: request.turnId };
  }

  function approvalTitle(method: string) {
    if (method.includes("commandExecution")) return "Подтвердить команду";
    if (method.includes("fileChange")) return "Подтвердить изменение файлов";
    if (method.includes("permissions")) return "Расширить доступ";
    if (method.includes("mcpServer")) return "MCP запрашивает ввод";
    return "Требуется подтверждение";
  }

  function approvalBody(request: ApprovalRequest) {
    const params = request.params ?? {};
    if (request.method.includes("commandExecution")) {
      return params.command || "Codex хочет выполнить команду.";
    }
    if (request.method.includes("fileChange")) {
      return params.reason || params.grantRoot || "Codex хочет изменить файлы.";
    }
    if (request.method.includes("permissions")) {
      return params.reason || params.cwd || "Codex просит дополнительные права.";
    }
    return params.reason || "Codex ожидает решение.";
  }

  function respondApproval(decision: "accept" | "acceptForSession" | "decline" | "cancel", content?: McpElicitationContent) {
    if (!approvalRequest || connectionRef.current === "idle" || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const params = approvalRequest.params ?? {};
    let result: unknown = { decision };

    if (mcpElicitation) {
      if (decision === "acceptForSession" || (decision === "accept" &&
        (mcpElicitation.kind === "unsupported" || (mcpElicitation.kind === "form" && !content)))) return;
      result = { action: decision, content: decision === "accept" ? content ?? null : null };
    } else if (approvalRequest.method.includes("permissions")) {
      result =
        decision === "accept" || decision === "acceptForSession"
          ? {
              permissions: params.permissions ?? {},
              scope: decision === "acceptForSession" ? "session" : "turn",
              strictAutoReview: false
            }
          : { permissions: {}, scope: "turn", strictAutoReview: false };
    }

    send({
      type: "respondRequest",
      requestId: approvalRequest.requestId,
      result
    });
    addLog(`${approvalTitle(approvalRequest.method)}: ${decision}`);
    const taskId = approvalRequest.source.taskId;
    if (taskId && taskId === activeWorkspaceTaskIdRef.current) {
      // This decision resolves a single action. Only a terminal turn event supplies its outcome.
      const next = approvalRequests.find(item => item !== approvalRequest && item.source.taskId === taskId);
      const summary = next ? approvalTitle(next.method) : decision === "cancel" ?
        (mcpElicitation ? "Запрос MCP отменён, задача продолжается" : "Ожидаю результата остановки") :
        decision === "decline" ? "Действие отклонено, задача продолжается" : "Работа продолжена";
      updateWorkspaceTask(taskId, { status: next ? "waiting" : "running", summary, unread: !!next });
      if (!next) setTaskActivity(summary);
    }
    setApprovalRequests((current) => current.filter((item) => item.requestId !== approvalRequest.requestId));
  }

  function notifyUser(title: string, body: string) {
    if (!preferencesRef.current.notifyOnCompletion || typeof window === "undefined") return;
    if (!("Notification" in window)) return;
    const show = () => new Notification(title, { body });

    if (Notification.permission === "granted") {
      show();
    } else if (Notification.permission === "default") {
      void Notification.requestPermission().then((permission) => {
        if (permission === "granted") show();
      });
    }
  }

  function handleNotification(method: string, params: any) {
    if (method === "thread/started" && params.thread) {
      // A new implicit turn needs its id. Explicit navigation selects the correlated reply.
      if (!activeTaskIdentityRef.current.threadId && activeWorkspaceTaskIdRef.current &&
          (pendingSends.current.has(activeWorkspaceTaskIdRef.current) || activeReview.current)) {
        activeTaskIdentityRef.current = { ...activeTaskIdentityRef.current, threadId: params.thread.id };
        if (!activeThreadRef.current) {
          activeThreadRef.current = params.thread;
          setActiveThread(params.thread);
        }
        const key = workspaceChatKey(selectedProfileIdRef.current, params.thread.id);
        const newKey = workspaceChatKey(selectedProfileIdRef.current, "new");
        replaceQueue(taskQueueRef.current.map(t => t.chatKey === newKey ? { ...t, chatKey: key } : t));
        updateWorkspaceTask(activeWorkspaceTaskIdRef.current, workspaceTaskChatContext(selectedProfileIdRef.current, params.thread));
      }
      // Only a list reply can add a server match to a search or archived view.
      if (!listScope.current?.term.trim() && !listScope.current?.archived) {
        setThreads((current) => [params.thread, ...current.filter((thread) => thread.id !== params.thread.id)]);
      }
    }

    if (method === "turn/started") {
      if (!isTurnEventForActiveTask(activeTaskIdentityRef.current, params)) {
        addLog("Игнорирую turn/started не от текущей задачи");
        return;
      }
      activeTaskIdentityRef.current = mergeTurnIdentity(
        activeTaskIdentityRef.current,
        params
      );
      setBusy(true);
      if (!runtimeBusy && !activeWorkspaceTaskIdRef.current) startTaskMetrics();
      setTaskCompletedAt(null);
      setTaskActivity(activeReview.current ? "Ревью изменений" :
        compaction.pending.current ? "Сжимаю контекст" : "Начинаю задачу");
      mergeAndSetTaskTokens(params);
      resetTaskCollectors();
      if (deferredStop.current && (deferredStop.current === activeWorkspaceTaskIdRef.current ||
          (compaction.pending.current && deferredStop.current === "compact:" + compaction.pending.current.viewId))) stopCurrentTask();
    }

    const taskScopedMethods = new Set([
      "item/started",
      "item/agentMessage/delta",
      "item/plan/delta",
      "turn/plan/updated",
      "item/commandExecution/outputDelta",
      "thread/tokenUsage/updated",
      "item/completed"
    ]);

    if (taskScopedMethods.has(method)) {
      const hasActiveTask = runtimeBusy || Boolean(
        activeTaskIdentityRef.current.threadId ||
        activeTaskIdentityRef.current.turnId
      );
      if (!hasActiveTask) {
        addLog(`Игнорирую ${method}: активной задачи нет`);
        return;
      }
      if (!isTurnEventForActiveTask(activeTaskIdentityRef.current, params)) {
        addLog(`Игнорирую ${method} не от текущей задачи`);
        return;
      }
      activeTaskIdentityRef.current = mergeTurnIdentity(
        activeTaskIdentityRef.current,
        params
      );
      // Like metrics, the latest plan belongs to the running turn, not the
      // currently visible transcript. Moving between chats must not discard it.
      if (method === "turn/plan/updated") {
        if (Array.isArray(params.plan)) {
          setLatestPlan({ profileId: selectedProfileIdRef.current, threadId: activeTaskIdentityRef.current.threadId,
            steps: params.plan.filter((entry: any) => typeof entry?.step === "string" &&
              ["pending", "inProgress", "completed"].includes(entry.status)) });
        }
        return;
      }
      if (method === "thread/tokenUsage/updated" || method === "item/started" || method === "item/completed") mergeAndSetTaskTokens(params);
      if (method === "item/completed" && params.item) {
        const command = commandSummaryFromItem(params.item);
        if (command) taskCommandsRef.current = [...taskCommandsRef.current, command];
        const files = fileSummariesFromItem(params.item);
        if (files.length) taskFilesRef.current = mergeFiles(taskFilesRef.current, files);
      }
      // Collect the running turn's metrics even when viewing another chat,
      // but never put its events into the visible transcript.
      const owner = activeTaskIdentityRef.current.threadId;
      if (owner && owner !== activeThreadRef.current?.id) return;
    }

    if (method === "item/started" && params.item) {
      const next = itemToMessage(params.item);
      if (next) {
        setTaskActivity(activityLabelForMessage(next));
        setMessages((current) => upsertMessage(current, next));
      }
    }

    if (method === "item/agentMessage/delta") {
      setTaskActivity("Пишу ответ");
      setMessages((current) =>
        upsertMessage(
          current,
          { id: params.itemId, role: "assistant", text: params.delta || "" },
          true
        )
      );
    }

    if (method === "item/plan/delta") {
      setTaskActivity("Планирую шаги");
      setMessages((current) =>
        upsertMessage(
          current,
          { id: params.itemId, role: "assistant", title: planMessageTitle, text: params.delta || "" },
          true
        )
      );
    }

    if (method === "item/commandExecution/outputDelta") {
      setTaskActivity("Выполняю команду");
      setMessages((current) =>
        upsertMessage(
          current,
          { id: params.itemId, role: "tool", title: "Команда", text: params.delta || "" },
          true
        )
      );
    }

    if (method === "item/completed" && params.item) {
      const next = itemToMessage(params.item);
      if (next) {
        setTaskActivity(activityLabelForMessage(next));
        setMessages((current) => upsertMessage(current, next));
      }
    }

    if (method === "turn/completed") {
      const hasActiveTask = runtimeBusy || Boolean(
        activeTaskIdentityRef.current.threadId ||
        activeTaskIdentityRef.current.turnId
      );
      if (!hasActiveTask) {
        addLog("Игнорирую turn/completed: активной задачи нет");
        return;
      }
      const decision = completionDecisionForActiveTask(
        activeTaskIdentityRef.current,
        params
      );
      if (!decision.shouldComplete) {
        addLog(`Игнорирую turn/completed: ${decision.reason}`);
        return;
      }
      activeTaskIdentityRef.current = mergeTurnIdentity(
        activeTaskIdentityRef.current,
        params
      );
      const parsedTurn = parseTurnEvent(params);
      const completedAt = decision.completedAtSeconds
        ? decision.completedAtSeconds * 1000
        : Date.now();
      const startedAt = taskStartedAtRef.current ?? completedAt;
      const tokens = mergeTokenStats(taskTokensRef.current, extractTokenStats(params));
      taskTokensRef.current = tokens;
      setBusy(false);
      const owner = activeTaskIdentityRef.current.threadId;
      if (owner) turnSteering.finishTurn(workspaceChatKey(selectedProfileIdRef.current, owner), activeTaskIdentityRef.current.turnId);
      const visible = owner === activeThreadRef.current?.id;
      const compacted = compaction.finish(owner, decision.status === "completed" ? { phase: "done", label: "Контекст сжат" } :
        { phase: "failed", label: decision.errorMessage || (decision.status === "interrupted" ? "Сжатие остановлено" : "Не удалось сжать контекст") });
      setTaskCompletedAt(visible ? completedAt : null);
      setTaskActivity(
        decision.status === "failed"
          ? "Ошибка"
          : decision.status === "interrupted"
            ? "Остановлено"
            : "Готово"
      );
      setTaskTokens(tokens);
      const taskSummary: TaskSummary = {
        id: `summary-${completedAt}`,
        profileId: selectedProfileIdRef.current,
        threadId: owner,
        title: compacted ? "Сжатие контекста" : workspaceStateRef.current.tasks.find(task => task.id === activeWorkspaceTaskIdRef.current)?.title ||
          (visible ? activeThreadTitle : "Задача"),
        status: decision.status,
        errorMessage: decision.errorMessage,
        elapsedMs: decision.durationMs ?? completedAt - startedAt,
        tokens,
        files: taskFilesRef.current,
        commands: taskCommandsRef.current,
        tests: taskCommandsRef.current.filter((command) => isTestLikeCommand(command.command)),
        completedAt
      };
      setLastTaskSummary(taskSummary);
      updateWorkspaceTask(activeWorkspaceTaskIdRef.current, {
        status: decision.status,
        completedAt,
        unread: true,
        summary: decision.errorMessage || turnOutcomeLabels[decision.status],
        metrics: {
          durationMs: taskSummary.elapsedMs,
          inputTokens: tokens?.input,
          outputTokens: tokens?.output,
          totalTokens: tokens?.total,
          filesChanged: taskSummary.files.length,
          commandsRun: taskSummary.commands.length
        }
      });
      activeWorkspaceTaskIdRef.current = "";
      if (!compacted && decision.status === "failed" && visible) {
        setError(decision.errorMessage || "Codex завершил задачу с ошибкой.");
      }
      clearActiveTaskIdentity();
      writeStoredActiveTask(null);
      setRecoveryTask(null);
      addLog(
        parsedTurn.turnId
          ? `Задача завершена: ${decision.status} · ${parsedTurn.turnId}`
          : `Задача завершена: ${decision.status}`
      );
      notifyUser(turnOutcomeLabels[decision.status], taskSummary.title);
      if (preferencesRef.current.autoRefreshHistory) {
        send({ type: "listThreads", searchTerm: searchRef.current });
      }
      runNextQueuedTask();
    }
  }

  function rememberConnectionFocus(button: HTMLButtonElement | null) {
    if (button && button === button.ownerDocument.activeElement) connectionFocusSource.current = button;
  }

  function connectProject(profileId = selectedProfileId, attempt: "direct" | "retry" = "direct") {
    if (!profileId) {
      setProfileOpen(true);
      return;
    }
    finishCreation();
    skillCatalog.reset();
    setTerminalSession(null);
    resetHistoryView();
    if (pendingWorkspaceTabRef.current?.profileId !== profileId) pendingWorkspaceTabRef.current = null;
    leaveTaskConnection();
    ++listId.current;
    setApprovalRequests([]);
    wantedProfile.current = profileId;
    selectedProfileIdRef.current = profileId;
    connectionRef.current = "connecting";
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    setInput(workspaceDraft(profileId));
    manualDisconnectRef.current = false;
    if (attempt === "direct") setReconnectAttempt(0);
    setReconnectPaused(false);
    setSelectedProfileId(profileId);
    setAvailableModels(fallbackCodexModels);
    setError("");
    setMessages([]);
    setActiveThread(null);
    setThreads([]);
    setBusy(false);
    clearActiveTaskIdentity();
    setLoadingThreadId("");
    setOpenStepGroups({});
    didRestoreThreadRef.current = false;
    restoreThreadIdRef.current = readStoredUiState().lastThreadByProfile?.[profileId];
    setConnection("connecting");
    addLog("Подключаюсь к проекту");
    send({
      type: "connect",
      clientListsThreads: true,
      profileId,
      viewId: ++connectionView.current,
      password: sessionPasswordsRef.current[profileId] || undefined
    });
  }

  function runProject(profileId: string, opener: HTMLButtonElement) {
    if (connection === "connecting") return;

    if (profileId === selectedProfileId && connection === "connected") {
      return;
    }

    rememberConnectionFocus(opener);
    connectProject(profileId);
  }

  async function openProjectWindow(profileId = selectedProfileId) {
    if (!profileId || !window.codexRemote) return;
    try {
      await window.codexRemote.openWorkspace(profileId);
      addLog("Проект открыт в отдельном окне");
    } catch (windowError) {
      setError(windowError instanceof Error ? windowError.message : "Не удалось открыть окно проекта.");
    }
  }

  function openThreadContextMenu(event: MouseEvent | React.KeyboardEvent, thread: CodexThread) {
    const opener = event.currentTarget.closest(".thread-row")?.querySelector<HTMLElement>(".thread-main");
    const anchor = opener && menuAnchor(event, opener);
    if (anchor) { setProjectMenu(null); setThreadMenu({ thread, ...anchor }); }
  }

  function openProjectContextMenu(event: MouseEvent | React.KeyboardEvent, profile: CodexProfile) {
    const opener = event.currentTarget.closest(".project-row")?.querySelector<HTMLElement>(".project-open");
    const anchor = opener && menuAnchor(event, opener);
    if (anchor) { setThreadMenu(null); setProjectMenu({ profile, ...anchor }); }
  }

  function toggleComposerMenu(event: MouseEvent) {
    event.stopPropagation();
    if (!isComposerMenuOpen && connectionRef.current === "connected") {
      send({ type: "listModels" });
    }
    setComposerMenuOpen((current) => {
      const nextOpen = !current;
      if (!nextOpen) {
        setOpenComposerSubmenu(null);
      }
      return nextOpen;
    });
  }

  function finishComposerChoice() {
    composerSettingsButtonRef.current?.focus({ preventScroll: true });
    setComposerMenuOpen(false);
    setOpenComposerSubmenu(null);
  }

  function updateSelectedModel(model: string) {
    if (!selectedProfile) {
      setProfileOpen(true);
      return;
    }

    finishComposerChoice();
    void chooseProfileModel(selectedProfile.id, model);
  }

  function checkCodexCli() {
    if (!selectedProfileId) {
      setProfileOpen(true);
      return;
    }
    setCliProfileId(selectedProfileId);
    setCliPhase("checking");
    send({
      type: "checkCodexCli",
      profileId: selectedProfileId,
      password: sessionPasswords[selectedProfileId] || undefined
    });
  }

  function updateCodexCli() {
    if (!selectedProfileId) {
      setProfileOpen(true);
      return;
    }
    setCliProfileId(selectedProfileId);
    setCliPhase("updating");
    send({
      type: "updateCodexCli",
      profileId: selectedProfileId,
      password: sessionPasswords[selectedProfileId] || undefined
    });
  }

  function disconnect() {
    rememberConnectionFocus(welcomeConnectionButtonRef.current);
    finishCreation();
    skillCatalog.reset();
    setTerminalSession(null);
    if (isSocketReady) setRecoveringTransport(false);
    pendingWorkspaceTabRef.current = null;
    leaveTaskConnection();
    setApprovalRequests([]);
    wantedProfile.current = "";
    restoreOnSocketOpen.current = false;
    connectionRef.current = "idle";
    resetHistoryView();
    ++listId.current;
    manualDisconnectRef.current = true;
    stopReconnect();
    send({ type: "disconnect", viewId: ++connectionView.current });
    setConnection("idle");
    setBusy(false);
    clearActiveTaskIdentity();
    setLoadingThreadId("");
    writeStoredActiveTask(null);
    setRecoveryTask(null);
    addLog("Отключено вручную");
  }

  function workspaceDraft(profileId: string, threadId = "new") {
    return workspaceView.draft(workspaceStateRef.current, workspaceChatKey(profileId, threadId));
  }

  function clearQueuedContext() {
    const queued = taskQueueRef.current;
    if (!queued.length) return;
    replaceQueue([]);
    // Prepend in reverse so the draft reads in the original FIFO order.
    for (const task of [...queued].reverse()) {
      restoreOutgoing(task.chatKey, task.text, task.attachments);
      updateWorkspaceTask(task.workspaceTaskId, { status: "interrupted", completedAt: Date.now(), summary: "Не отправлено. Возвращено в черновик." });
    }
  }

  function leaveTaskConnection() {
    setDeletingThread(null);
    deletions.reset();
    turnSteering.reset();
    pendingFork.current = null;
    setForkNotice(null);
    compaction.reset();
    clearQueuedContext();
    const id = activeWorkspaceTaskIdRef.current;
    if (id && !cancelCheckpoint(id)) {
      updateWorkspaceTask(id, { status: "interrupted", completedAt: Date.now(), unread: true,
        summary: "Соединение закрыто. Проверьте результат в истории чата." });
    }
    pendingSends.current.clear();
    activeWorkspaceTaskIdRef.current = "";
    clearActiveTaskIdentity();
    setBusy(false);
  }

  function upsertWorkspaceTask(task: WorkspaceTaskRecord) {
    setWorkspaceState((current) => ({
      ...current,
      tasks: [task, ...current.tasks.filter((item) => item.id !== task.id)].slice(0, 500)
    }));
  }

  function workspaceTaskChatContext(profileId: string, thread: CodexThread | null) {
    const chatTitle = thread && (metadataByProfile[profileId]?.[thread.id]?.title || thread.name || thread.preview)?.trim();
    return { threadId: thread?.id, chatTitle: chatTitle || undefined };
  }

  function rememberWorkspaceTaskChatNames(profileId: string, items: readonly CodexThread[]) {
    if (!items.length || !workspaceStateRef.current.tasks.some(task => task.profileId === profileId && task.threadId)) return;
    const names = new Map<string, string>();
    for (const thread of items) {
      const { chatTitle } = workspaceTaskChatContext(profileId, thread);
      if (chatTitle) names.set(thread.id, chatTitle);
    }
    if (!names.size) return;
    setWorkspaceState(current => {
      let changed = false;
      const tasks = current.tasks.map(task => {
        const chatTitle = task.profileId === profileId && task.threadId ? names.get(task.threadId) : undefined;
        if (!chatTitle || chatTitle === task.chatTitle) return task;
        changed = true;
        return { ...task, chatTitle };
      });
      return changed ? { ...current, tasks } : current;
    });
  }

  function workspaceTaskChatName(task: WorkspaceTaskRecord) {
    const { profileId, threadId } = task;
    if (!threadId) return undefined;
    return metadataByProfile[profileId]?.[threadId]?.title?.trim() || task.chatTitle ||
      workspaceState.openTabs.find(tab => tab.profileId === profileId && tab.threadId === threadId)?.title;
  }

  function updateWorkspaceTask(taskId: string, patch: Partial<WorkspaceTaskRecord>) {
    if (!taskId) return;
    setWorkspaceState((current) => ({
      ...current,
      tasks: current.tasks.map((task) =>
        task.id === taskId ? { ...task, ...patch, updatedAt: Date.now() } : task
      )
    }));
  }

  function markWorkspaceTaskRead(taskId: string) {
    setWorkspaceState(current => ({
      ...current, tasks: current.tasks.map(task => task.id === taskId && task.unread ? { ...task, unread: false } : task)
    }));
  }

  function markAllWorkspaceTasksRead() {
    setWorkspaceState((current) => ({
      ...current,
      tasks: current.tasks.map((task) => ({ ...task, unread: false }))
    }));
  }

  function selectWorkspaceTask(task: WorkspaceTaskRecord) {
    if (!task.threadId) return;
    if (activateWorkspaceTab({
      profileId: task.profileId,
      threadId: task.threadId,
      title: workspaceTaskChatName(task) || "Чат",
      path: task.path || ""
    })) setTaskCenterOpen(false);
  }

  function activateWorkspaceTab(tab: WorkspaceChatTab) {
    if (!availableProfileIds.has(tab.profileId)) return false;
    const key = workspaceChatKey(tab.profileId, tab.threadId);
    setWorkspaceState((current) => ({ ...current, activeChatKey: key }));
    if (tab.profileId !== selectedProfileId || connection !== "connected") {
      pendingWorkspaceTabRef.current = tab;
      connectProject(tab.profileId);
    } else {
      openWorkspaceChat(tab);
    }
    return true;
  }

  function openWorkspaceChat(tab: WorkspaceChatTab) {
    // A filtered or paginated sidebar is not a directory of all valid chats.
    selectThread(threads.find(item => item.id === tab.threadId) ?? {
      id: tab.threadId, name: tab.title, cwd: tab.path, preview: "", source: "",
      status: "idle", createdAt: 0, updatedAt: 0
    });
  }

  function closeWorkspaceTab(tab: WorkspaceChatTab) {
    const key = workspaceChatKey(tab.profileId, tab.threadId);
    rememberProjectThread(tab.profileId, null, tab.threadId);
    const remaining = workspaceStateRef.current.openTabs.filter(
      (item) => workspaceChatKey(item.profileId, item.threadId) !== key
    );
    const wasActive = workspaceStateRef.current.activeChatKey === key;
    const nextTab = wasActive ? remaining[remaining.length - 1] : undefined;
    setWorkspaceState((current) => ({
      ...current,
      openTabs: remaining,
      activeChatKey: nextTab
        ? workspaceChatKey(nextTab.profileId, nextTab.threadId)
        : wasActive
          ? null
          : current.activeChatKey
    }));
    if (nextTab) {
      activateWorkspaceTab(nextTab);
    } else if (wasActive) {
      resetHistoryView();
      clearQueuedContext();
      setActiveThread(null);
      setMessages([]);
      setInput(workspaceDraft(selectedProfileId));
    }
  }

  function selectThread(thread: CodexThread, intent: "select" | "refresh" = "select") {
    if (forkNotice?.phase === "created" && forkNotice.copy.id === thread.id) setForkNotice(null);
    const sameChat = thread.id === activeThread?.id;
    if (sameChat && (loadingThreadId === thread.id || (intent === "select" && !historyFailed))) return;
    resetHistoryView();
    didRestoreThreadRef.current = true;
    if (!sameChat) {
      clearQueuedContext();
      setInput(workspaceDraft(selectedProfileId, thread.id));
    }
    setActiveThread(thread);
    setMessages([]);
    setLoadingThreadId(thread.id);
    setOpenStepGroups({});
    setTaskCompletedAt(null);
    send({ type: "readThread", threadId: thread.id });
  }

  function newThread() {
    if (pendingCreation.current || connectionRef.current !== "connected" || wsRef.current?.readyState !== WebSocket.OPEN) return;
    resetHistoryView();
    clearQueuedContext();
    didRestoreThreadRef.current = true;
    setActiveThread(null);
    setMessages([]);
    setLoadingThreadId("new");
    setOpenStepGroups({});
    setTaskCompletedAt(null);
    if (activeThreadRef.current) setInput(workspaceDraft(selectedProfileId));
    send({ type: "newThread" });
  }

  function togglePin(thread: CodexThread) {
    return pins.toggle(selectedProfileId, thread.id, Boolean(threadMetadata[thread.id]?.pinned));
  }

  function openRenameThread(thread: CodexThread, opener: HTMLElement) {
    renameOpenerRef.current = opener;
    setRenameError("");
    setRenamingThread(thread);
    setRenameValue(displayTitleOf(thread, threadMetadata[thread.id]));
  }

  async function saveThreadTitle(event: FormEvent) {
    event.preventDefault();
    if (!renamingThread || renamePending.current) return;

    const nextTitle = renameValue.trim();
    if (!nextTitle) {
      setRenameError("Название чата не может быть пустым.");
      renameInputRef.current?.focus();
      return;
    }

    const threadId = renamingThread.id;
    renamePending.current = true;
    setSavingTitle(true);
    setRenameError("");
    try {
      const response = await fetch(`/api/thread-metadata/${encodeURIComponent(threadId)}`, {
        method: "PATCH",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: selectedProfileId, title: nextTitle })
      });
      const data = (await response.json()) as { metadata?: ThreadMetadata; error?: string };
      if (!response.ok) {
        throw new Error(data.error || "Не удалось переименовать чат.");
      }
      applyMetadata(selectedProfileId, threadId, { title: data.metadata?.title ?? nextTitle });
      setRenamingThread(null);
    } catch (failure) {
      setRenameError(failure instanceof Error && failure.name === "TimeoutError"
        ? "Нет ответа о сохранении. Можно повторить попытку."
        : failure instanceof Error ? failure.message : "Не удалось переименовать чат.");
      renameInputRef.current?.focus();
    } finally {
      renamePending.current = false;
      setSavingTitle(false);
    }
  }

  function askDeleteThread(thread: CodexThread) {
    if (connectionRef.current === "connected" && !deletions.pending.current.has(thread.id)) setDeletingThread(thread);
  }

  function confirmDeleteThread() {
    if (!deletingThread || connectionRef.current !== "connected" || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const id = deletingThread.id;
    const request = ++viewSequence.current;
    if (!deletions.begin(id, request)) return;
    setDeletingThread(null);
    send({ type: "deleteThread", threadId: id, viewId: request });
  }

  async function hideActiveThreadLocally() {
    if (!activeThread || !historyFailed || !isThreadNotFoundError(historyError)) return;
    const id = activeThread.id, profileId = selectedProfileId, originView = viewId.current;
    if (!await hiding.save(profileId, id, true)) return;
    applyMetadata(profileId, id, { pinned: undefined, hidden: true });
    finishLocalHide(profileId, id, originView);
  }

  async function restoreHiddenThread(id: string) {
    const profileId = selectedProfileId;
    if (!threadMetadata[id]?.hidden || !await hiding.save(profileId, id, false)) return false;
    applyMetadata(profileId, id, { hidden: undefined });
    if (selectedProfileIdRef.current === profileId && wantedProfile.current === profileId && connectionRef.current === "connected") {
      if (restoreThreadIdRef.current === id) restoreThreadIdRef.current = undefined;
      refreshThreads(searchRef.current);
    }
    return true;
  }

  function closeHiddenChats() {
    setHiddenChatsOwner("");
    if (hiddenChatsFromSidebar.current && !hiddenThreadIds.length) {
      queueMicrotask(() => {
        if (document.activeElement === document.body) chatSearchRef.current?.focus();
      });
    }
  }

  async function assignLegacyMetadata(id: string) {
    const profileId = selectedProfileId, originView = viewId.current;
    setThreadMenu(null);
    try {
      const response = await fetch(`/api/thread-metadata/${encodeURIComponent(id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ profileId, assignLegacy: true })
      });
      const data = await response.json() as { metadata?: ThreadMetadata; error?: string };
      if (!response.ok || !data.metadata) throw new Error(data.error || "Не удалось привязать прежние настройки.");
      applyMetadata(profileId, id, data.metadata);
      setUnassignedMetadata(current => { const next = { ...current }; delete next[id]; return next; });
      if (data.metadata.hidden) finishLocalHide(profileId, id, originView);
    } catch (error) {
      if (selectedProfileIdRef.current === profileId) setError(error instanceof Error ? error.message : "Не удалось привязать прежние настройки.");
    }
  }

  function finishLocalHide(profileId: string, id: string, originView: number) {
    rememberProjectThread(profileId, null, id);
    if (selectedProfileIdRef.current !== profileId || activeThreadRef.current?.id !== id || viewId.current !== originView) return;
    resetHistoryView();
    clearQueuedContext();
    setActiveThread(null);
    setMessages([]);
    setInput(workspaceDraft(profileId));
    setOpenStepGroups({});
  }

  function submitTaskOrQueue(text: string, inputItems: UserInput[] = [], taskAttachments: ComposerAttachment[] = []) {
    if (isBusy) {
      enqueueTask(text, inputItems, taskAttachments);
      return;
    }
    startTask(text, inputItems, taskAttachments);
  }

  function archiveActiveThread() {
    if (!activeThread) return;
    send({ type: "archiveThread", threadId: activeThread.id });
  }

  function unarchiveThread(thread: CodexThread) {
    send({ type: "unarchiveThread", threadId: thread.id });
    addLog("Восстанавливаю чат из архива");
  }

  function moveFocusOffRemovedThreadRow(threadId: string) {
    const from = document.activeElement?.closest<HTMLElement>(".thread-list .thread-row");
    if (!from || from.dataset.threadId !== threadId) return;
    const openers = Array.from(from.closest(".thread-list")?.querySelectorAll<HTMLButtonElement>(".thread-main") ?? []);
    const index = openers.findIndex(button => from.contains(button));
    if (index < 0) return;
    const enabled = (button: HTMLButtonElement) => !button.disabled;
    const target = openers.slice(index + 1).find(enabled) ?? openers.slice(0, index).reverse().find(enabled);
    const searchInput = chatSearchRef.current;
    (target ?? (searchInput && !searchInput.disabled ? searchInput : null))?.focus();
  }

  function forkChat(source: ForkSource) {
    if (pendingFork.current || connectionRef.current !== "connected" || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const id = ++viewSequence.current;
    pendingFork.current = { id, originView: viewId.current, profileId: selectedProfileIdRef.current, source };
    setForkNotice({ phase: "pending", source });
    send({ type: "forkThread", threadId: source.id, viewId: id, model: turnSettingsRef.current.model });
    addLog("Создаю копию чата");
  }

  function forkThread(thread: CodexThread | null) {
    if (thread) forkChat({ id: thread.id, title: displayTitleOf(thread, threadMetadata[thread.id]) });
  }

  function compactThread(threadId = activeThread?.id) {
    if (!threadId || runtimeBusy || activeWorkspaceTaskIdRef.current || connectionRef.current !== "connected" ||
        wsRef.current?.readyState !== WebSocket.OPEN) return;
    const request = compaction.begin(threadId);
    if (!request) return;
    activeTaskIdentityRef.current = { threadId };
    startTaskMetrics();
    resetTaskCollectors();
    setBusy(true);
    setTaskActivity("Сжимаю контекст");
    send({ type: "compactThread", threadId, viewId: request.viewId });
    addLog("Сжимаю контекст чата");
  }

  function startNativeReview(target: ReviewTarget = { type: "uncommittedChanges" }) {
    if (connectionRef.current !== "connected" || wsRef.current?.readyState !== WebSocket.OPEN) {
      setError("Сначала подключитесь к проекту.");
      return;
    }
    if (runtimeBusy || activeWorkspaceTaskIdRef.current || compaction.pending.current) return;
    const id = "review-" + crypto.randomUUID(), now = Date.now();
    activeReview.current = { id, key: composerKey };
    activeWorkspaceTaskIdRef.current = id;
    setReviewErrors(old => {
      if (!(composerKey in old)) return old;
      const next = { ...old }; delete next[composerKey]; return next;
    });
    upsertWorkspaceTask({ id, profileId: selectedProfileId, ...workspaceTaskChatContext(selectedProfileId, activeThread),
      path: selectedProfile?.projectPath, title: "Ревью изменений", status: "running",
      createdAt: now, updatedAt: now, startedAt: now, unread: false });
    activeTaskIdentityRef.current = { threadId: activeThread?.id };
    startTaskMetrics();
    setBusy(true);
    setTaskActivity("Запускаю review");
    resetTaskCollectors();
    send({
      type: "reviewStart",
      clientTaskId: id,
      threadId: activeThread?.id,
      target
    });
  }

  function codexCommand(subcommand: string) {
    const executable = selectedProfile?.codexBin || "codex";
    return `${executable === "codex" ? "codex" : shellQuotePath(executable)} ${subcommand}`;
  }

  function handleBareSlash(command: string) {
    switch (command) {
      case "diff":
        void openProjectDiff();
        return true;
      case "files":
      case "tree":
        openFilePanel();
        return true;
      case "check":
      case "health":
      case "status":
        void openProjectHealth();
        return true;
      case "terminal":
        openTerminalDrawer();
        return true;
      case "timeline":
      case "work":
        setTimelinePanel({ open: true });
        return true;
      case "journal":
      case "logs":
        setJournalOpen(true);
        return true;
      case "settings":
        openSettings();
        return true;
      case "new":
      case "clear":
        newThread();
        return true;
      case "fork":
        forkThread(activeThread);
        return true;
      case "archive":
        archiveActiveThread();
        return true;
      case "delete":
        if (activeThread) askDeleteThread(activeThread);
        return true;
      case "compact":
        compactThread();
        return true;
      case "model":
        setComposerMenuOpen(true);
        setOpenComposerSubmenu("model");
        return true;
      case "permissions":
        if (selectedProfile) openProfile(selectedProfile);
        return true;
      case "mention":
        setInput("@");
        return true;
      case "skills":
        setInput((current) => (current ? `${current.trim()} @skill:` : "@skill:"));
        return true;
      case "logout":
        openProjectCommands(codexCommand("logout"));
        return true;
      default:
        return false;
    }
  }

  function handleSlashInput(text: string) {
    const match = /^\/(\S+)(?:\s([\s\S]*))?$/.exec(text);
    if (!match) return false;
    const command = match[1].toLowerCase();
    // Only the first separator belongs to the shortcut. Its payload can be a shell script.
    const argument = match[2]?.trim() ? match[2] : "";
    switch (command) {
      case "commands":
      case "cmd":
        openProjectCommands(argument);
        return true;
      case "review":
        startNativeReview(parseReviewTarget(argument));
        return true;
      case "doctor":
        openProjectCommands(codexCommand(argument ? `doctor ${argument}` : "doctor --summary --ascii"));
        return true;
      case "mcp":
        if (argument) {
          openProjectCommands(codexCommand(`mcp ${argument}`));
        } else {
          openMcpPanel();
        }
        return true;
      case "plugins":
      case "plugin":
        openProjectCommands(codexCommand(argument ? `plugin ${argument}` : "plugin list"));
        return true;
      case "login":
        openProjectCommands(codexCommand(argument ? `login ${argument}` : "login"));
        return true;
      case "app-server":
        openProjectCommands(codexCommand(argument ? `app-server ${argument}` : "app-server --help"));
        return true;
      case "remote-control":
        openProjectCommands(codexCommand(argument ? `remote-control ${argument}` : "remote-control --help"));
        return true;
      case "sandbox":
        openProjectCommands(codexCommand(argument ? `sandbox ${argument}` : "sandbox --help"));
        return true;
      case "completion":
        openProjectCommands(codexCommand(argument ? `completion ${argument}` : "completion --help"));
        return true;
      case "exec-server":
        openProjectCommands(codexCommand(argument ? `exec-server ${argument}` : "exec-server --help"));
        return true;
      case "cloud":
        openProjectCommands(codexCommand(argument ? `cloud ${argument}` : "cloud"));
        return true;
      case "apply":
        openProjectCommands(codexCommand(argument ? `apply ${argument}` : "apply TASK_ID"));
        return true;
      case "features":
        openProjectCommands(codexCommand(argument ? `features ${argument}` : "features list"));
        return true;
      case "goal":
        submitTaskOrQueue(argument ? `/goal ${argument}` : "Покажи текущую цель задачи и прогресс.");
        return true;
      default:
        // A question starting with a zero-argument shortcut is still a message.
        return !argument && handleBareSlash(command);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = input.trim() ? input : "";
    if (connection !== "connected" || loadingThreadId || steering || backgroundTask || fileImportQueues.has(composerKey)) return;
    if (openTemplateCommand(input)) return;
    const outgoingAttachments = attachments;
    if (!text && !outgoingAttachments.length) return;
    turnSteering.edit(composerKey);
    setInput("");
    // Commands consume their own text, not the draft files they never use.
    if (handleSlashInput(input.trimStart())) return;
    updateFileFeedback({ notice: "" });
    setAttachments([]);
    submitTaskOrQueue(text, attachmentsToInput(text, outgoingAttachments), outgoingAttachments);
  }

  function openProfile(profile?: CodexProfile, template?: CodexProfile) {
    setEditingProfile(profile ?? null);
    const nextDraft = profile
      ? {
          name: profile.name,
          mode: profile.mode,
          sshTarget: profile.sshTarget,
          port: profile.port,
          identityFile: profile.identityFile,
          projectPath: profile.projectPath,
          codexBin: profile.codexBin,
          model: profile.model,
          updateCommand: profile.updateCommand,
          quickCommands: profile.quickCommands ?? [],
          approvalPolicy: profile.approvalPolicy,
          sandboxMode: profile.sandboxMode
        }
      : template
        ? {
            ...emptyDraft,
            mode: template.mode,
            sshTarget: template.sshTarget,
            port: template.port,
            identityFile: template.identityFile,
            projectPath: "",
            codexBin: template.codexBin,
            model: template.model,
            updateCommand: template.updateCommand,
            quickCommands: template.quickCommands ?? [],
            approvalPolicy: template.approvalPolicy,
            sandboxMode: template.sandboxMode
          }
        : emptyDraft;
    setDraft(nextDraft);
    resetDirectoryBrowser();
    setProfileOpen(true);
  }

  function editCodexCommand() {
    if (!selectedProfile) return;
    if (isSettingsOpen) closeSettings();
    focusCodexCommandOnOpen.current = true;
    openProfile(selectedProfile);
  }

  function closeProfileEditor() {
    setProfileSaveError("");
    setProfileSshError(null);
    setProfileHasLaterEdits(false);
    resetDirectoryBrowser();
    setProfileOpen(false);
    setEditingProfile(null);
    setDraft(emptyDraft);
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (profileSaveInFlight.current) return;
    setProfileSaveError("");
    const sshError = profileSshValidation(draft);
    setProfileSshError(sshError);
    if (sshError) return;
    if (tooManyQuickCommands) {
      const field = quickCommandsInput.current;
      const details = field?.closest("details");
      if (details) details.open = true;
      field?.focus();
      return;
    }
    profileSaveInFlight.current = true;
    const submittedRevision = profileDraftRevision.current;
    setSavingProfile(true);
    setProfileHasLaterEdits(false);
    const { password, sshTarget, port, identityFile, ...rawProfilePayload } = draft;
    const profilePayload = {
      ...rawProfilePayload,
      ...(draft.mode === "ssh" ? { sshTarget, port, identityFile } : {}),
      name: rawProfilePayload.name.trim() || basenameOf(rawProfilePayload.projectPath.trim())
    };
    const url = editingProfile ? `/api/profiles/${editingProfile.id}` : "/api/profiles";
    try {
      const response = await fetch(url, {
        method: editingProfile ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profilePayload)
      });
      const data = await response.json() as { profile?: CodexProfile; error?: string };
      if (!response.ok || !data.profile) throw new Error(data.error || "Не удалось сохранить профиль.");
      const profile = data.profile;
      setError("");
      if (editingProfile?.id === cliProfileId && editingProfile.codexBin !== profile.codexBin) {
        setCliStatus(null);
        setCliPhase("idle");
      }
      if (profile.mode === "ssh" && password) {
        try {
          if (!await storeEnteredPassword(profile, password)) {
            keepTemporaryPassword(profile);
            setError("Проект изменился в другом окне. Пароль не сохранён. Проверьте подключение в карточке проекта.");
          }
        } catch {
          keepTemporaryPassword(profile, password);
          setError("Проект сохранён, но записать новый пароль в защищённое хранилище не удалось. В этом окне он доступен до закрытия.");
        }
      } else if (editingProfile && endpointKey(editingProfile) !== endpointKey(profile)) {
        keepTemporaryPassword(profile);
        await loadSecretStatus("endpoint-change");
      }
      // Saving a different profile is not a switch of the live bridge.
      if (connectionRef.current === "idle") setSelectedProfileId(profile.id);
      writeRecentProjectPath(profile.projectPath);
      setRecentProjectPaths(readRecentProjectPaths());
      await loadProfiles().catch(() => {
        setProfiles(current => current.some(p => p.id === profile.id)
          ? current.map(p => p.id === profile.id ? profile : p)
          : [profile, ...current]);
        setError("Проект сохранён, но обновить список проектов не удалось.");
      });
      if (profileDraftRevision.current === submittedRevision) {
        closeProfileEditor();
      } else {
        // A successful POST owns this ID; the next explicit save must update it.
        setEditingProfile(profile);
        if (password) setDraft(current => current.password === password && endpointKey(current) === endpointKey(profile)
          ? { ...current, password: undefined } : current);
        setProfileHasLaterEdits(true);
      }
    } catch (cause) {
      setProfileSaveError(cause instanceof Error ? cause.message : "Не удалось сохранить профиль.");
    } finally {
      profileSaveInFlight.current = false;
      setSavingProfile(false);
    }
  }

  function finishProfileRemoval(id: string) {
    rememberProjectThread(id, null);
    terminalLine.forget(id);
    threadOrderStore.forget(id);
    setMetadataByProfile(current => { const next = { ...current }; delete next[id]; return next; });
    setDeletingProfile(null);
    setProfiles(current => current.filter(profile => profile.id !== id));
    if (selectedProfileIdRef.current !== id) return;
    if (connectionRef.current !== "idle" || wantedProfile.current === id) disconnect();
    const next = profiles.find(profile => profile.id !== id);
    setSelectedProfileId(next?.id || "");
    setActiveThread(null);
    setMessages([]);
    setThreads([]);
    setInput(next ? workspaceDraft(next.id) : "");
  }

  function refreshThreads(nextSearch = search) {
    setSearch(nextSearch);
    send({ type: "listThreads", searchTerm: nextSearch, archived: showArchivedThreads });
  }

  const slashCommandActions = useMemo(
    () => [
      { command: "/diff", label: "Показать изменения" },
      { command: "/files", label: "Файлы проекта" },
      { command: "/status", label: "Проверить проект" },
      { command: "/review", label: "Code review изменений" },
      { command: "/compact", label: "Сжать контекст" },
      { command: "/fork", label: "Сделать копию чата" },
      { command: "/archive", label: "Архивировать чат" },
      { command: "/delete", label: "Удалить чат" },
      { command: "/new", label: "Новый чат" },
      { command: "/commands", label: "Команды проекта" },
      { command: "/terminal", label: "Терминал" },
      { command: "/timeline", label: "Ход работы" },
      { command: "/templates", label: "Шаблоны задач" },
      { command: "/doctor", label: "Диагностика Codex" },
      { command: "/features", label: "Флаги Codex" },
      { command: "/mcp", label: "MCP серверы" },
      { command: "/plugins", label: "Плагины" },
      { command: "/login", label: "Войти в Codex" },
      { command: "/logout", label: "Выйти из Codex" },
      { command: "/app-server", label: "App server" },
      { command: "/remote-control", label: "Remote control" },
      { command: "/sandbox", label: "Sandbox" },
      { command: "/completion", label: "Shell completion" },
      { command: "/cloud", label: "Codex Cloud" },
      { command: "/apply", label: "Применить patch" },
      { command: "/mention", label: "Упомянуть файл" },
      { command: "/model", label: "Модель и рассуждение" },
      { command: "/permissions", label: "Доступ и подтверждения" },
      { command: "/skills", label: "Skills" },
      { command: "/journal", label: "Журнал событий" }
    ],
    []
  );
  const slashQuery = input.startsWith("/") ? input.slice(1).trim().toLowerCase() : "";
  const slashDismissed = dismissedSlash?.owner === composerKey && dismissedSlash.text === input;
  const visibleSlashCommands = connection === "connected" && input.startsWith("/") && !slashDismissed
    ? slashCommandActions
        .filter((item) => `${item.command} ${item.label}`.toLowerCase().includes(slashQuery))
        .slice(0, 8)
    : [];
  const slashSuggestionsOpen = visibleSlashCommands.length > 0;
  const composerSuggestionsOpen = slashSuggestionsOpen || mentionPickerOpen;
  const isSlashControl = useCallback((target: EventTarget | null) => target instanceof Node &&
    (target === composerInputRef.current || Boolean(slashSuggestionsRef.current?.contains(target))), []);

  useEffect(() => {
    if (!slashSuggestionsOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!isSlashControl(event.target)) setDismissedSlash({ owner: composerKey, text: input });
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [slashSuggestionsOpen, isSlashControl, composerKey, input]);

  useLayoutEffect(() => {
    const anchor = composerBoxRef.current;
    if (!anchor || !composerSuggestionsOpen) return;
    const fit = () => anchor.style.setProperty("--suggest-above-composer", `${anchor.getBoundingClientRect().top}px`);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(anchor);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      anchor.style.removeProperty("--suggest-above-composer");
    };
  }, [composerSuggestionsOpen]);

  function dismissMentionOnEscape(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    if (!mentionPickerOpen || event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        (target !== composerInputRef.current && !(target instanceof Element && target.closest(".mention-suggest")))) return;
    event.preventDefault();
    event.stopPropagation();
    mentions.dismiss();
  }

  function dismissSlashOnBlur(event: React.FocusEvent<HTMLElement>) {
    if (slashSuggestionsOpen && !isSlashControl(event.relatedTarget)) setDismissedSlash({ owner: composerKey, text: input });
  }

  function handleSlashSuggestionKey(event: React.KeyboardEvent<HTMLElement>) {
    const menu = slashSuggestionsRef.current;
    if (!menu || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      composerInputRef.current?.focus({ preventScroll: true });
      setDismissedSlash({ owner: composerKey, text: input });
      return true;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
    const editor = composerInputRef.current;
    if (editor && event.currentTarget === editor &&
        (editor.selectionStart !== editor.value.length || /[\r\n]/.test(editor.value))) return false;
    const options = [...menu.querySelectorAll("button")];
    if (!options.length) return false;
    const down = event.key === "ArrowDown";
    const current = options.findIndex(option => option === document.activeElement);
    const next = current === -1 ? (down ? 0 : options.length - 1) : (current + (down ? 1 : -1) + options.length) % options.length;
    event.preventDefault();
    options[next]?.focus();
    return true;
  }

  function chooseSlashSuggestion(command: string) {
    // The suggestion unmounts; a dialog opened by the command needs a stable opener.
    composerInputRef.current?.focus({ preventScroll: true });
    if (openTemplateCommand(command)) return;
    setInput("");
    handleSlashInput(command);
  }

  const canSend = connection === "connected" && !loadingThreadId && !steering && !backgroundTask && !readingFiles && (input.trim().length > 0 || attachments.length > 0);
  const sendButtonLabel = readingFiles ? "Читаю вложения…" : isBusy ? "В очередь" : "Отправить";
  const isCliWorking = cliPhase === "checking" || cliPhase === "updating";
  const isCodexMissing = Boolean(selectedCliStatus?.missing);
  const needsCodexCommand = isCodexMissing && (selectedProfile?.codexBin || "codex") !== "codex";
  const isCodexBroken = Boolean(selectedCliStatus?.broken);
  const cliVersionLabel = isCodexBroken
    ? "повреждена"
    : needsCodexCommand ? "команда не найдена"
    : isCodexMissing ? "не установлен"
    : selectedCliStatus?.installed || "не проверено";
  const canRunCodexAction =
    Boolean(selectedProfileId) &&
    !isCliWorking &&
    Boolean(isCodexMissing || isCodexBroken || selectedCliStatus?.updateAvailable);
  const codexActionLabel = needsCodexCommand ? "Изменить команду Codex"
    : isCodexBroken ? "Восстановить" : isCodexMissing ? "Установить" : "Обновить";
  const runCodexAction = needsCodexCommand ? editCodexCommand : updateCodexCli;
  const canCancelConnecting = Boolean(selectedProfile) && connection === "connecting" &&
    !recoveringTransport && reconnectAttempt === 0;
  useLayoutEffect(() => {
    const source = connectionFocusSource.current;
    connectionFocusSource.current = null;
    if (!source) return;
    const doc = source.ownerDocument;
    if (doc.activeElement !== source && doc.activeElement !== doc.body) return;
    if (canCancelConnecting) welcomeConnectionButtonRef.current?.focus();
    else if (doc.activeElement === doc.body) {
      (welcomeConnectionButtonRef.current ?? activeProjectButtonRef.current ?? sidebarToggleRef.current)?.focus();
    }
  }, [connection, canCancelConnecting]);
  const showCodexBootstrap =
    Boolean(selectedProfile) &&
    connection !== "connected" &&
    !canCancelConnecting &&
    Boolean(selectedCliStatus?.missing || selectedCliStatus?.broken);
  const rootClassName = [
    "app-shell",
    "command-studio",
    platformClassName,
    `theme-${preferences.theme}`,
    // "system" resolves to a concrete class so every themed rule applies.
    preferences.theme === "system" ? (systemThemeIsDark ? "theme-dark" : "theme-light") : "",
    preferences.animations ? "motion-on" : "motion-off",
    preferences.compactMode ? "compact-mode" : "",
    isSidebarCollapsed ? "sidebar-collapsed" : "",
    isResponseInspectorOpen ? "inspector-open" : "",
    isBusy ? "task-active" : ""
  ]
    .filter(Boolean)
    .join(" ");
  const portalClassName = rootClassName.replace("app-shell", "app-portal");
  const themeTokenStyle = {
    ...(customAccent
      ? {
          "--ai-accent": customAccent.accent,
          "--ai-accent-strong": customAccent.ink
        }
      : {}),
    ...(preferences.connectionColor ? { "--connected-accent": preferences.connectionColor } : {}),
    ...(preferences.userMessageColor ? { "--user-message-bg": preferences.userMessageColor, "--user-message-ink": bubbleInk(preferences.userMessageColor) } : {})
  } as CSSProperties;
  const lastLogLine = logs[0]?.text || "нет событий";
const appVersion = "1.11.196";
  const accountQuota = accountRateLimits?.rateLimits;
  const preferenceAlert = preferenceStore.error && <div className="error-banner preference-error">
    <span role="alert">{preferenceStore.error}{enterToSendRecovery && " Enter добавляет новую строку в этом окне."}</span>
    <div className="error-banner-actions">
      <button type="button" onClick={() => void preferenceStore.retry()}>Повторить</button>
      <button type="button" className="icon-only" aria-label="Закрыть ошибку настроек" onClick={preferenceStore.dismiss}><X size={14} /></button>
    </div>
  </div>;
  const repoUrl = "https://github.com/rub1kub/codex-remote-console";
  const releaseUrl = `${repoUrl}/releases/tag/v${appVersion}`;
  const commandActions = useMemo<CommandAction[]>(
    () => [
      {
        id: "new-thread",
        label: "Новый диалог",
        detail: selectedProfile ? projectTitleOf(selectedProfile) : "сначала подключите проект",
        icon: <MessageSquare size={15} />,
        disabled: connection !== "connected" || creatingChat,
        run: newThread
      },
      {
        id: "task-center",
        label: "Центр задач",
        detail: "активные, ожидающие и завершенные задачи",
        icon: <Activity size={15} />,
        run: () => setTaskCenterOpen(true)
      },
      {
        id: "project-workbench",
        label: "Проект: Git, сервер и инструкции",
        detail: selectedProfile?.projectPath || "выберите проект",
        icon: <GitBranch size={15} />,
        disabled: !selectedProfileId,
        run: () => setProjectWorkbenchOpen(true)
      },
      {
        id: "project-window",
        label: "Открыть проект в новом окне",
        detail: "независимое подключение для параллельной задачи",
        icon: <Monitor size={15} />,
        disabled: !selectedProfileId || !window.codexRemote,
        run: () => void openProjectWindow()
      },
      {
        id: "settings",
        label: "Настройки",
        detail: "Codex, внешний вид, поведение",
        icon: <SlidersHorizontal size={15} />,
        run: openSettings
      },
      {
        id: "project",
        label: "Добавить проект",
        detail: selectedProfile ? `на основе ${serverLabelOf(selectedProfile)}` : "сервер или локальная папка",
        icon: <Folder size={15} />,
        run: () => openProfile(undefined, selectedProfile)
      },
      {
        id: "refresh",
        label: "Обновить чаты",
        detail: selectedProfile?.projectPath || "нет проекта",
        icon: <RefreshCw size={15} />,
        disabled: connection !== "connected",
        run: () => refreshThreads()
      },
      {
        id: "hidden-chats",
        label: "Скрытые чаты",
        detail: "вернуть локально скрытый чат в список",
        icon: <EyeOff size={15} />,
        disabled: !selectedProfileId,
        run: () => { hiddenChatsFromSidebar.current = false; setHiddenChatsOwner(selectedProfileId); }
      },
      {
        id: "health",
        label: "Проверить проект",
        detail: "git, scripts, проверки, логи",
        icon: <Check size={15} />,
        disabled: !selectedProfileId,
        run: () => void openProjectHealth()
      },
      {
        id: "diff",
        label: "Изменения",
        detail: "открыть встроенный diff",
        icon: <FileText size={15} />,
        disabled: !selectedProfileId,
        run: () => void openProjectDiff()
      },
      {
        id: "files",
        label: "Файлы проекта",
        detail: selectedProfile?.projectPath || "обзор папок и файлов",
        icon: <FolderOpen size={15} />,
        disabled: !selectedProfileId,
        run: openFilePanel
      },
      {
        id: "templates",
        label: "Шаблоны задач",
        detail: "готовые промпты для частых сценариев",
        icon: <MessageSquare size={15} />,
        run: () => setTemplatesPanel({ open: true })
      },
      {
        id: "timeline",
        label: "Ход работы",
        detail: `${timelineStepCount} действий · ${timelineCommandCount} команд`,
        icon: <History size={15} />,
        run: () => setTimelinePanel({ open: true })
      },
      {
        id: "project-commands",
        label: "Команды проекта",
        detail: quickCommands.slice(0, 2).join(" · ") || "быстрые команды",
        icon: <Terminal size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands()
      },
      {
        id: "doctor",
        label: "Диагностика Codex",
        detail: "codex doctor --summary",
        icon: <Check size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("doctor --summary --ascii"))
      },
      {
        id: "features",
        label: "Флаги Codex",
        detail: "codex features list",
        icon: <SlidersHorizontal size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("features list"))
      },
      {
        id: "review",
        label: "Review изменений",
        detail: "нативный codex review текущего дерева",
        icon: <ShieldAlert size={15} />,
        disabled: connection !== "connected",
        run: () => startNativeReview({ type: "uncommittedChanges" })
      },
      {
        id: "mcp",
        label: "MCP серверы",
        detail: "список и команды управления",
        icon: <Server size={15} />,
        disabled: !selectedProfileId,
        run: openMcpPanel
      },
      {
        id: "plugins",
        label: "Плагины Codex",
        detail: "codex plugin list",
        icon: <Upload size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("plugin list"))
      },
      {
        id: "login",
        label: "Войти в Codex",
        detail: "codex login",
        icon: <KeyRound size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("login"))
      },
      {
        id: "logout",
        label: "Выйти из Codex",
        detail: "codex logout",
        icon: <Power size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("logout"))
      },
      {
        id: "app-server",
        label: "App server",
        detail: "codex app-server --help",
        icon: <Server size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("app-server --help"))
      },
      {
        id: "remote-control",
        label: "Remote control",
        detail: "codex remote-control --help",
        icon: <Monitor size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("remote-control --help"))
      },
      {
        id: "cloud",
        label: "Codex Cloud",
        detail: "codex cloud",
        icon: <Monitor size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("cloud list"))
      },
      {
        id: "sandbox",
        label: "Sandbox",
        detail: "codex sandbox --help",
        icon: <ShieldAlert size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("sandbox --help"))
      },
      {
        id: "completion",
        label: "Shell completion",
        detail: "codex completion --help",
        icon: <Terminal size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("completion --help"))
      },
      {
        id: "exec-server",
        label: "Exec server",
        detail: "codex exec-server --help",
        icon: <Server size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("exec-server --help"))
      },
      {
        id: "apply",
        label: "Применить patch",
        detail: "codex apply TASK_ID",
        icon: <FileText size={15} />,
        disabled: !selectedProfileId,
        run: () => openProjectCommands(codexCommand("apply TASK_ID"))
      },
      {
        id: "journal",
        label: "Журнал событий",
        detail: logs[0]?.text || "тихая диагностика",
        icon: <History size={15} />,
        run: () => setJournalOpen(true)
      },
      {
        id: "terminal-drawer",
        label: "Терминал",
        detail: "постоянная сессия с живым выводом",
        icon: <Terminal size={15} />,
        disabled: !selectedProfileId,
        run: () => openTerminalDrawer()
      },
      {
        id: "app-update",
        label: "Обновление приложения",
        detail: appUpdateLabel,
        icon: <Download size={15} />,
        run: () => void checkAppUpdate()
      },
      {
        id: "reconnect",
        label: "Переподключиться",
        detail: selectedProfile ? serverLabelOf(selectedProfile) : "нет проекта",
        icon: <RefreshCw size={15} />,
        disabled: !selectedProfileId || connection === "connecting",
        run: () => connectProject()
      },
      {
        id: "check-cli",
        label: "Проверить Codex CLI",
        detail: selectedProfile ? serverLabelOf(selectedProfile) : "нет проекта",
        icon: <Download size={15} />,
        disabled: !selectedProfileId || isCliWorking,
        run: checkCodexCli
      },
      {
        id: "disconnect",
        label: "Отключиться",
        detail: selectedProfile ? projectTitleOf(selectedProfile) : "нет активного подключения",
        icon: <Power size={15} />,
        disabled: connection !== "connected",
        run: disconnect
      }
    ],
    [
      appUpdateLabel,
      connection,
      creatingChat,
      isCliWorking,
      logs,
      quickCommands,
      selectedProfile,
      selectedProfileId,
      timelineCommandCount,
      timelineStepCount
    ]
  );
  const filteredCommandActions = useMemo(() => {
    const query = commandQuery.trim().toLowerCase();
    if (!query) {
      const primaryActions = new Set([
        "new-thread",
        "task-center",
        "project-workbench",
        "health",
        "diff",
        "files",
        "project-commands",
        "templates",
        "timeline",
        "settings",
        "journal",
        "reconnect"
      ]);
      return commandActions.filter((action) => primaryActions.has(action.id));
    }
    return commandActions.filter((action) =>
      `${action.label} ${action.detail}`.toLowerCase().includes(query)
    );
  }, [commandActions, commandQuery]);
  const renderLayer = (content: ReactNode) =>
    typeof document === "undefined"
      ? content
      : createPortal(<div className={portalClassName} style={themeTokenStyle}>{content}</div>, document.body);

  const forkFeedback = forkNotice && <div className="thread-fork-feedback">
    <span role={forkNotice.phase === "failed" ? "alert" : "status"}>{forkNotice.phase === "pending"
      ? `Создаю копию «${forkNotice.source.title}»…`
      : forkNotice.phase === "failed" ? `Не удалось скопировать «${forkNotice.source.title}»: ${forkNotice.reason}`
      : `Копия «${forkNotice.source.title}» создана.`}</span>
    {forkNotice.phase === "failed" && <button className="secondary-button" onClick={() => forkChat(forkNotice.source)}>Повторить копирование</button>}
    {forkNotice.phase === "created" && <button className="secondary-button" onClick={() => selectThread(forkNotice.copy)}>Открыть копию</button>}
  </div>;
  const renderThreadRow = (thread: CodexThread) => {
    const pinned = Boolean(threadMetadata[thread.id]?.pinned);
    const isCurrent = activeThread?.id === thread.id;
    const isThreadLoading = loadingThreadId === thread.id;
    const deletion = deletions.rows[thread.id];
    const hideNotice = hiding.notices[workspaceChatKey(selectedProfileId, thread.id)];
    const isDeleting = deletion?.phase === "pending";
    const deleteHint = deletion?.phase === "failed" ? `Не удалось удалить чат: ${deletion.message}` : "Удаляю чат…";
    const threadTitle = displayTitleOf(thread, threadMetadata[thread.id]);
    const compactRow = compaction.rows[thread.id];
    const pinNotice = pins.notices[workspaceChatKey(selectedProfileId, thread.id)];
    const pinHint = pinNotice?.phase === "saving" ? "Сохраняю закрепление…" : pinNotice?.message;
    return (
      <div
        key={thread.id}
        data-thread-id={thread.id}
        data-section={pinned ? "pinned" : "recent"}
        className={`thread-row ${isCurrent ? "active" : ""} ${pinned ? "pinned" : ""}`}
        onContextMenu={(event) => openThreadContextMenu(event, thread)}
        title={reorderEnabled ? "Перетащите чат выше или ниже · ПКМ: меню чата" : "ПКМ: меню чата"}
      >
        <button className="thread-main" title={threadTitle} draggable={reorderEnabled && !isDeleting}
          aria-haspopup="menu"
          aria-current={isCurrent || undefined}
          onKeyDown={e => {
            if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) return openThreadContextMenu(e, thread);
            if (!reorderEnabled || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            const up = e.key === "ArrowUp", other = neighbor(thread, up ? -1 : 1);
            if (other) moveThread(thread.id, other.id, up ? "before" : "after", true);
          }}
          onClick={() => selectThread(thread)} disabled={isDeleting}>
          <span>{threadTitle}</span>
          <small>{formatDate(thread.updatedAt)} · {thread.source}</small>
          {deletion && <small role={isDeleting ? "status" : "alert"} title={deleteHint}
            className={`compact-feedback ${deletion.phase}`}>{deleteHint}</small>}
          {compactRow && <small role="status" title={compactRow.label} className={`compact-feedback ${compactRow.phase}`}>{compactRow.label}</small>}
          {pinNotice && <small role={pinNotice.phase === "failed" ? "alert" : "status"} title={pinHint}
            className={`compact-feedback ${pinNotice.phase}`}>{pinHint}</small>}
          {hideNotice?.action === "hide" && (activeThread?.id !== thread.id || !historyError) && <small
            role={hideNotice.phase === "failed" ? "alert" : "status"} className={`compact-feedback ${hideNotice.phase}`}>
            {hideNotice.phase === "failed" ? hideNotice.message : "Скрываю чат…"}
          </small>}
        </button>
        <div className="thread-actions">
          {isThreadLoading && <Loader2 size={14} className="thread-loading spin" aria-hidden="true" />}
          {activeThread?.id !== thread.id && (
            <button
              className="thread-action"
              onClick={() => void togglePin(thread)}
              title={pinned ? "Открепить чат" : "Закрепить чат"}
              aria-label={pinned ? "Открепить чат" : "Закрепить чат"}
              aria-pressed={pinned}
              disabled={isDeleting}
            >
              <Pin size={14} fill={pinned ? "currentColor" : "none"} />
            </button>
          )}
        </div>
      </div>
    );
  };

  function runCommandAction(action: CommandAction) {
    if (action.disabled) return;
    closeCommand();
    setCommandQuery("");
    action.run();
  }

  function setSidebarWidthVar(width: number | null) {
    const shell = shellRef.current;
    if (!shell) return;
    if (width === null) {
      shell.style.removeProperty("--sidebar-width");
    } else {
      shell.style.setProperty("--sidebar-width", `${width}px`);
    }
  }

  function currentSidebarWidth() {
    const spring = sidebarSpringRef.current;
    if (spring) return spring.value;
    const sidebar = shellRef.current?.querySelector<HTMLElement>(".sidebar");
    if (sidebar) return sidebar.getBoundingClientRect().width;
    return isSidebarCollapsed ? sidebarCollapsedWidth : readStoredSidebarWidth() ?? sidebarDefaultWidth;
  }

  function stopSidebarSpring() {
    const spring = sidebarSpringRef.current;
    if (spring?.frame != null) window.cancelAnimationFrame(spring.frame);
    if (spring?.timer != null) window.clearTimeout(spring.timer);
    sidebarSpringRef.current = null;
    return spring;
  }

  function finishSidebarMotion(target: number) {
    if (target <= sidebarCollapsedWidth + 1) {
      setSidebarWidthVar(null);
      setSidebarCollapsed(true);
    } else {
      setSidebarWidthVar(target);
      setSidebarCollapsed(false);
      uiStorage().setItem(sidebarWidthStorageKey, String(Math.round(target)));
    }
  }
  finishSidebarMotionRef.current = finishSidebarMotion;

  function springSidebarTo(target: number, initialVelocity = 0) {
    const reducedMotion = sidebarMotionQueryRef.current?.matches ?? window.matchMedia?.(sidebarReducedMotionQuery).matches;
    if (!preferences.animations || reducedMotion) {
      stopSidebarSpring();
      finishSidebarMotion(target);
      return;
    }

    const existing = sidebarSpringRef.current;
    if (existing) {
      // Retarget mid-flight; velocity carries over so there is no hard cut.
      existing.target = target;
      if (initialVelocity !== 0) existing.velocity = initialVelocity;
      if (target > sidebarCollapsedWidth + 1) setSidebarCollapsed(false);
      return;
    }

    const spring = {
      frame: null as number | null,
      timer: null as number | null,
      value: currentSidebarWidth(),
      velocity: initialVelocity,
      target
    };
    sidebarSpringRef.current = spring;
    if (target > sidebarCollapsedWidth + 1) setSidebarCollapsed(false);

    // Critically damped: settles in ~0.35s with no overshoot.
    const stiffness = 320;
    const damping = 2 * Math.sqrt(stiffness);
    let last = performance.now();

    const step = (now: number) => {
      if (sidebarSpringRef.current !== spring) return;
      if (spring.timer !== null) {
        window.clearTimeout(spring.timer);
        spring.timer = null;
      }
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const displacement = spring.value - spring.target;
      spring.velocity += (-stiffness * displacement - damping * spring.velocity) * dt;
      spring.value += spring.velocity * dt;
      if (Math.abs(spring.value - spring.target) < 0.5 && Math.abs(spring.velocity) < 8) {
        sidebarSpringRef.current = null;
        finishSidebarMotion(spring.target);
        return;
      }
      setSidebarWidthVar(spring.value);
      schedule();
    };

    // rAF when frames flow; a timeout fallback keeps the spring advancing
    // when the window is occluded and rAF starves.
    const schedule = () => {
      spring.frame = window.requestAnimationFrame(step);
      spring.timer = window.setTimeout(() => {
        if (sidebarSpringRef.current !== spring) return;
        if (spring.frame) window.cancelAnimationFrame(spring.frame);
        step(performance.now());
      }, 64);
    };

    schedule();
  }

  function toggleSidebar() {
    // At zoomed/narrow widths CSS clamps the track and hides the separator.
    // Collapsing there must not save the clamped width as a desktop preference.
    if (!isSidebarCollapsed && !sidebarSpringRef.current && sidebarSeparatorRef.current?.getClientRects().length) {
      rememberExpandedWidth(currentSidebarWidth());
    }
    springSidebarTo(isSidebarCollapsed ? readStoredSidebarWidth() ?? sidebarDefaultWidth : sidebarCollapsedWidth);
  }

  function rememberExpandedWidth(width: number) {
    if (width >= sidebarMinWidth && width <= sidebarMaxWidth) {
      uiStorage().setItem(sidebarWidthStorageKey, String(Math.round(width)));
    }
  }

  function resizeSidebarByKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const width = Math.round(sidebarSpringRef.current?.target ?? currentSidebarWidth());
    let target: number;
    switch (event.key) {
      case "ArrowLeft": target = width <= sidebarMinWidth ? sidebarCollapsedWidth : Math.max(sidebarMinWidth, width - 10); break;
      case "ArrowRight": target = Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, width + 10)); break;
      case "Home": target = sidebarCollapsedWidth; break;
      case "End": target = sidebarMaxWidth; break;
      case "Enter": target = width <= sidebarCollapsedWidth ? readStoredSidebarWidth() ?? sidebarDefaultWidth : sidebarCollapsedWidth; break;
      default: return;
    }
    event.preventDefault();
    if (target === sidebarCollapsedWidth) rememberExpandedWidth(width);
    stopSidebarSpring();
    finishSidebarMotion(target);
  }

  function sidebarWidthWithRubber(raw: number) {
    if (raw > sidebarMaxWidth) {
      return sidebarMaxWidth + rubberband(raw - sidebarMaxWidth, 120);
    }
    if (raw < sidebarCollapsedWidth) {
      // The dimension is the room left before the panel hits zero, so the
      // rubber band can never pull the width negative.
      return Math.max(
        sidebarCollapsedWidth - rubberband(sidebarCollapsedWidth - raw, sidebarCollapsedWidth - 16),
        16
      );
    }
    return raw;
  }

  function handleSidebarResizeStart(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const startWidth = currentSidebarWidth();
    stopSidebarSpring();
    setSidebarWidthVar(startWidth);
    if (isSidebarCollapsed) setSidebarCollapsed(false);
    sidebarDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
      history: [{ t: performance.now(), x: event.clientX }]
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is an enhancement; tracking works without it.
    }
  }

  function handleSidebarResizeMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = sidebarDragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const now = performance.now();
    drag.history.push({ t: now, x: event.clientX });
    while (drag.history.length > 1 && (drag.history.length > 6 || now - drag.history[0].t > 100)) {
      drag.history.shift();
    }
    setSidebarWidthVar(sidebarWidthWithRubber(drag.startWidth + (event.clientX - drag.startX)));
  }

  function handleSidebarResizeEnd(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = sidebarDragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    sidebarDragRef.current = null;
    const raw = drag.startWidth + (event.clientX - drag.startX);
    const first = drag.history[0];
    const lastSample = drag.history[drag.history.length - 1];
    const velocity =
      lastSample.t > first.t ? ((lastSample.x - first.x) / (lastSample.t - first.t)) * 1000 : 0;
    const projected = raw + projectMomentum(velocity);
    const target =
      projected < sidebarCollapseThreshold
        ? sidebarCollapsedWidth
        : Math.min(Math.max(projected, sidebarMinWidth), sidebarMaxWidth);
    springSidebarTo(target, velocity);
  }

  return (
    <main className={rootClassName} style={themeTokenStyle} ref={shellRef} {...approvalGestures}>
      <div className="window-titlebar">
        <button
          ref={sidebarToggleRef}
          type="button"
          className="titlebar-sidebar-toggle"
          onClick={toggleSidebar}
          aria-expanded={!isSidebarCollapsed}
          aria-controls="project-sidebar"
          title={isSidebarCollapsed ? "Развернуть боковую панель" : "Свернуть боковую панель"}
          aria-label={isSidebarCollapsed ? "Развернуть боковую панель" : "Свернуть боковую панель"}
        >
          {isSidebarCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
        </button>
      </div>

      <aside className="sidebar" id="project-sidebar">
        <div
          ref={sidebarSeparatorRef}
          className="sidebar-resize-handle"
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-controls="project-sidebar"
          aria-valuemin={sidebarCollapsedWidth}
          aria-valuemax={sidebarMaxWidth}
          aria-label="Изменить ширину боковой панели"
          title="Ширина панели: ← и →. Enter — свернуть или развернуть"
          onKeyDown={resizeSidebarByKey}
          onBlur={event => {
            // Zoom or a narrow window can hide the separator while it owns focus.
            if (!event.relatedTarget && document.activeElement === document.body &&
              !event.currentTarget.getClientRects().length) {
              sidebarToggleRef.current?.focus({ preventScroll: true });
            }
          }}
          onPointerDown={handleSidebarResizeStart}
          onPointerMove={handleSidebarResizeMove}
          onPointerUp={handleSidebarResizeEnd}
          onPointerCancel={handleSidebarResizeEnd}
          onDoubleClick={() => springSidebarTo(sidebarDefaultWidth)}
        />
        <section className="project-panel">
          <div className="section-head">
            <div>
              <Folder size={15} />
              {!isSidebarCollapsed && <span>Проекты</span>}
            </div>
            <button
              className="small-command"
              onClick={() => openProfile(undefined, selectedProfile)}
              title="Добавить проект"
              aria-label="Добавить проект"
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="project-list">
            {projectGroups.map((group) => (
              <section key={group.key} className="project-group" role="group" aria-label={group.label}>
                <div className="server-row" title={group.label}>
                  <Server size={13} />
                  {!isSidebarCollapsed && <><span>{group.name}</span>{group.port && <small>порт {group.port}</small>}</>}
                </div>
                {group.profiles.map((profile) => {
                  const isActiveProject = profile.id === selectedProfileId;
                  const projectConnection = isActiveProject ? connection : "idle";
                  const projectStateLabel =
                    projectConnection === "connected"
                      ? "Подключено"
                      : projectConnection === "connecting"
                        ? "Подключение"
                        : "Не подключено";
                  const projectTitle = projectTitleOf(profile);
                  const pathHint = group.pathHints.get(profile.id);

                  const canDisconnectProject = isActiveProject && projectConnection === "connected";

                  return (
                    <div
                      key={profile.id}
                      className={`project-row ${isActiveProject ? "active" : ""} ${projectConnection}`}
                      onContextMenu={(event) => openProjectContextMenu(event, profile)}
                    >
                      <button
                        ref={isActiveProject ? activeProjectButtonRef : undefined}
                        className="project-open" type="button"
                        aria-haspopup="menu"
                        onKeyDown={event => {
                          if (event.key === "Escape" && focusedProject?.id === profile.id && event.currentTarget.matches(":focus-visible")) {
                            event.stopPropagation();
                            setFocusedProjectId("");
                            return;
                          }
                          // A reconnect cancellation may move focus here mid-keystroke.
                          if (event.key === "Enter" && event.repeat) {
                            event.preventDefault();
                            return;
                          }
                          openProjectContextMenu(event, profile);
                        }}
                        onFocus={() => setFocusedProjectId(profile.id)}
                        onBlur={() => setFocusedProjectId("")}
                        onClick={event => runProject(profile.id, event.currentTarget)}
                        disabled={connection === "connecting"}
                        title={`${projectTitle} · ${group.label} · ${profile.projectPath} · ${projectStateLabel}`}
                        aria-label={`${projectTitle}. ${projectStateLabel}${profile.mode === "ssh" ? ". " + group.label : ""}`}
                        aria-description={profile.projectPath}
                      >
                        <Folder className="project-icon" size={15} />
                        {!isSidebarCollapsed && (
                          <span className="project-copy">
                            <span className="project-name-line">
                              <span className="project-name">{projectTitle}</span>
                            </span>
                            <small className="project-path" dir={pathHint ? "ltr" : "rtl"} title={profile.projectPath}>
                              <bdi dir="auto">{pathHint || profile.projectPath}</bdi>
                            </small>
                          </span>
                        )}
                      </button>
                      {canDisconnectProject && (
                        <button
                          type="button"
                          className="project-disconnect"
                          onClick={(event) => {
                            event.stopPropagation();
                            const action = event.currentTarget;
                            if (action === document.activeElement) {
                              const opener = action.closest(".project-row")?.querySelector<HTMLButtonElement>(".project-open");
                              opener?.focus({ preventScroll: true });
                            }
                            disconnect();
                          }}
                          title="Отключить проект"
                          aria-label="Отключить проект"
                        >
                          <Power size={14} />
                        </button>
                      )}
                      {projectConnection === "connecting" && (
                        <Loader2 size={13} className="project-activity spin" aria-hidden="true" />
                      )}
                      {projectConnection === "connected" && (
                        <span className="project-activity project-dot" aria-hidden="true" />
                      )}
                    </div>
                  );
                })}
              </section>
            ))}
            {profiles.length === 0 && (
              <div className="empty-note">Проектов пока нет.</div>
            )}
          </div>

          <button
            type="button"
            className="sidebar-tasks-row"
            onClick={() => setTaskCenterOpen(true)}
            title="Центр задач"
          >
            <Activity size={15} />
            {!isSidebarCollapsed && <span>Задачи</span>}
            {activeTaskCount > 0 && <small>{activeTaskCount}</small>}
          </button>
        </section>

        {!isSidebarCollapsed && (
          <>
            <div className="session-head">
              <div>
                <History size={15} />
                <span>Чаты</span>
                <small>{visibleThreads.length}</small>
              </div>
              <button className="new-dialog-button" aria-label="Новый диалог"
                onClick={event => { if (event.detail <= 1) newThread(); }} disabled={connection !== "connected" || creatingChat}>
                <Plus size={14} />
                <span>{creatingChat ? "Создаю…" : "Новый диалог"}</span>
              </button>
            </div>

            <div className="search-box">
              <Search size={15} />
              <input
                ref={chatSearchRef}
                value={search}
                disabled={connection !== "connected"}
                onChange={(event) => refreshThreads(event.target.value)}
                placeholder={showArchivedThreads ? "Поиск в архиве" : "Поиск чатов"}
                autoComplete="off"
              />
              <button
                type="button"
                className={showArchivedThreads ? "search-filter-button active" : "search-filter-button"}
                onClick={() => setShowArchivedThreads((current) => !current)}
                aria-pressed={showArchivedThreads}
                disabled={connection !== "connected"}
                aria-label={showArchivedThreads ? "Показать активные чаты" : "Открыть архив"}
                title={showArchivedThreads ? "Активные чаты" : "Архив"}
              >
                <Archive size={14} />
              </button>
            </div>

            {(hiddenThreadIds.length > 0 || showHiddenChats) && (
              <button type="button" className="hidden-chats-trigger" aria-haspopup="dialog"
                onClick={() => { hiddenChatsFromSidebar.current = true; setHiddenChatsOwner(selectedProfileId); }}>
                <EyeOff size={14} aria-hidden="true" />
                <span>Скрытые чаты</span><small aria-hidden="true">{hiddenThreadIds.length}</small>
              </button>
            )}
            {orderPhase && <div className="thread-order-notice" role={orderPhase === "failed" ? "alert" : "status"}>
              {orderPhase === "failed" ? "Не удалось сохранить порядок чатов. Повторите действие." : "Сохраняю порядок чатов…"}
            </div>}
            {forkFeedback}
            <ThreadReorderList key={selectedProfileId} enabled={reorderEnabled} move={moveThread}>
              {pinnedThreads.length > 0 && (
                <div className="thread-group-label">Закрепленные</div>
              )}
              {pinnedThreads.map(renderThreadRow)}
              {recentThreadGroups.map((group) => (
                <section className="thread-date-group" key={group.label}>
                  <div className="thread-group-label">{group.label}</div>
                  {group.items.map(renderThreadRow)}
                </section>
              ))}
              {connection === "connected" && listStatus.phase === "error" && (
                <div className="thread-list-failure">
                  <span role="alert">Не удалось загрузить список чатов. {listStatus.text}</span>
                  <button type="button" className="secondary-button" onClick={() => {
                    chatSearchRef.current?.focus();
                    refreshThreads();
                  }}>Повторить загрузку</button>
                </div>
              )}
              {connection === "connected" && listStatus.phase === "loading" && !visibleThreads.length && (
                <div className="empty-note" role="status">{search.trim() ? "Ищу чаты…" : "Загружаю список чатов…"}</div>
              )}
              {connection === "connected" && listStatus.phase === "ready" && visibleThreads.length === 0 && (
                <div className="empty-note">{search.trim() ? "По этому запросу чаты не найдены." : showArchivedThreads ? "В архиве пусто." : "В этой папке пока нет чатов."}</div>
              )}
            </ThreadReorderList>
          </>
        )}

      </aside>

      {focusedProject && <div className="project-focus-preview" aria-hidden="true">
        <strong><bdi dir="auto">{projectTitleOf(focusedProject)}</bdi></strong>
        <small><bdi dir="auto">{focusedProject.projectPath}</bdi></small>
      </div>}

      <section className={`chat ${isResponseInspectorOpen ? "with-inspector" : ""}`}>
        <div className="ambient-backdrop" aria-hidden="true">
          <img className="ambient-image ambient-image-light" src={ambientLight} alt="" />
          <img className="ambient-image ambient-image-dark" src={ambientDark} alt="" />
        </div>
        <header className="chat-header">
          <div className="chat-title">
            <h1 title={headerTitle}>{headerTitle}</h1>
            <p title={selectedProfile?.projectPath}>{selectedProfile?.projectPath || "Выберите сервер и папку проекта"}</p>
          </div>
          <div className="header-actions">
            <button ref={commandsButtonRef} className="header-settings" onClick={event => openCommand(event.detail === 0)} title="Команды" aria-label="Команды">
              {platformClassName === "platform-mac" ? <Command size={15} /> : <span>Ctrl</span>}
              <span>K</span>
            </button>
            {(lastTaskSummary || isBusy) && (
              <button
                className="toolbar-icon-button"
                onClick={() => setResponseInspectorOpen((current) => !current)}
                title={isResponseInspectorOpen ? "Закрыть детали задачи" : "Открыть детали задачи"}
                aria-label={isResponseInspectorOpen ? "Закрыть детали задачи" : "Открыть детали задачи"}
              >
                <PanelRightOpen size={15} />
              </button>
            )}
            <button
              className="toolbar-icon-button"
              onClick={openSettings}
              title="Настройки"
              aria-label="Настройки"
            >
              <SlidersHorizontal size={15} />
            </button>
          </div>
        </header>

        {(error || historyError || modelError || (preferenceAlert && !isSettingsOpen) || (isSidebarCollapsed && forkFeedback)) && <div className="chat-errors">
          {isSidebarCollapsed && forkFeedback}
          {!isSettingsOpen && preferenceAlert}
          {([["general", error], ["history", historyError], ["model", modelError]] as const).map(([scope, reason]) => {
            if (!reason) return null;
            const text = scope === "history" ? friendlyErrorMessage(reason) : reason;
            return <div className="error-banner" key={scope}>
                <span role="alert">{text}{scope === "history" && activeHide?.phase === "failed" && isThreadNotFoundError(reason)
                  ? " " + activeHide.message : ""}</span>
                <div className="error-banner-actions">
                  {isCodexBroken && (
                    <button type="button" onClick={updateCodexCli} disabled={isCliWorking}>
                      {cliPhase === "updating" ? "Восстанавливаю…" : "Восстановить Codex"}
                    </button>
                  )}
                  {isThreadNotFoundError(reason) && (
                    <>
                      <button type="button" onClick={() => refreshThreads()}>
                        Обновить
                      </button>
                      {scope === "history" && historyFailed && activeThread && (
                        <button type="button" aria-label="Скрыть" title="Скрыть из списка. Вернуть можно в «Скрытых чатах»."
                          disabled={activeHide?.phase === "saving"} onClick={() => void hideActiveThreadLocally()}>
                          {activeHide?.phase === "saving" ? "Скрываю…" : "Скрыть"}
                        </button>
                      )}
                    </>
                  )}
                  <ReportCopyButton key={reason} copy={() => copyErrorReport(text)} />
                  <button type="button" className="icon-only" onClick={() => scope === "model" ? dismissModelError(selectedProfileId) : scope === "history" ? setHistoryError("") : setError("")} aria-label="Закрыть">
                    <X size={14} />
                  </button>
                </div>
              </div>;
          })}
        </div>}

        {recoveringTransport ? (
          <div className="reconnect-banner" role="status">
            <Server size={15} aria-hidden="true" />
            <span>{isSocketReady
              ? "Локальная связь восстановлена. Подключаем проект заново…"
              : "Восстанавливаем связь с приложением. Отправка пока недоступна."}</span>
          </div>
        ) : connection !== "connected" && reconnectAttempt > 0 && !isReconnectPaused && (
          <div className="reconnect-banner">
            <Loader2 size={15} className="spin" />
            <span role="status">Соединение потеряно · переподключаюсь {reconnectAttempt}/5</span>
            <button type="button" onClick={event => {
              if (event.currentTarget === document.activeElement) {
                const project = activeProjectButtonRef.current;
                // Allow focus to scroll the current project into view in a long sidebar.
                (project && !project.disabled ? project : sidebarToggleRef.current)?.focus();
              }
              stopReconnect();
            }}>Остановить</button>
          </div>
        )}

        <div ref={transcriptRef} className={loadingThreadId || messages.length === 0 ? "messages empty" : "messages"}
          role="region" aria-label="История чата" tabIndex={!loadingThreadId && messages.length ? 0 : -1}
          onScroll={({ currentTarget: el }) => {
            // A scroll event queued by the previous layout can arrive before ResizeObserver.
            const height = el.clientHeight;
            if (height !== transcriptViewportHeight.current) return;
            const follow = el.scrollHeight - height - el.scrollTop < 56;
            if (!follow && followingRef.current && draftLayoutFrame.current !== null &&
                document.activeElement === composerInputRef.current) {
              restoreClampedTail.current = true;
              return;
            }
            if (follow !== followingRef.current) { followingRef.current = follow; setFollowingOutput(follow); }
          }}>
          {loadingThreadId ? (
            <div className="thread-loading-state">
              <Loader2 size={26} className="spin" />
              <h2>{creatingChat && loadingThreadId === "new" ? "Создаю диалог" : "Загружаю чат"}</h2>
              <p>{creatingChat && loadingThreadId === "new" ? "Пока можно подготовить текст и вложения." : "Поднимаю историю с сервера."}</p>
            </div>
          ) : showCodexBootstrap ? (
            <div className="bootstrap-card">
              <Terminal size={28} />
              <h2>{needsCodexCommand ? "Команда Codex не найдена" : isCodexBroken ? "Codex нужно восстановить" : "Codex не установлен"}</h2>
              <p>{selectedCliStatus?.message || "Установите Codex CLI на выбранном проекте и подключитесь снова."}</p>
              <div className="bootstrap-actions">
                <button type="button" className="primary-button" onClick={runCodexAction} disabled={isCliWorking}>
                  {needsCodexCommand ? <Pencil size={15} /> : cliPhase === "updating" ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  {needsCodexCommand ? codexActionLabel : `${codexActionLabel} Codex`}
                </button>
                <button type="button" className="secondary-button" onClick={checkCodexCli} disabled={isCliWorking}>
                  {cliPhase === "checking" ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                  Проверить
                </button>
                <button type="button" className="secondary-button" onClick={openSettings}>
                  <SlidersHorizontal size={15} />
                  Настройки
                </button>
              </div>
            </div>
          ) : recoveryTask && connection !== "connected" && !canCancelConnecting && recoveryTask.profileId === selectedProfileId ? (
            <div className="bootstrap-card recovery-card">
              <History size={28} />
              <h2>Есть незавершенная задача</h2>
              <p>{recoveryTask.title}</p>
              <div className="bootstrap-actions">
                <button type="button" className="primary-button" onClick={() => connectProject(recoveryTask.profileId)}>
                  <RefreshCw size={15} />
                  Переподключиться
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    writeStoredActiveTask(null);
                    setRecoveryTask(null);
                  }}
                >
                  <X size={15} />
                  Скрыть
                </button>
              </div>
            </div>
          ) : historyFailed && activeThread ? (
            <div className="welcome"><History size={26} /><h2>Не удалось открыть переписку</h2>
              <button className="secondary-button" onClick={() => selectThread(activeThread, "refresh")}>Повторить загрузку</button>
            </div>
          ) : messages.length === 0 && !olderCursor ? (
            <div className="welcome">
              <div className="welcome-mark" aria-hidden="true">
                <MessageSquare size={26} />
              </div>
              <h2>{!profiles.length ? "Подключите первый проект" : connection === "connecting" ? "Подключаемся к проекту" : connection !== "connected" ? "Проект не подключён" : activeThread ? "В этом чате пока нет сообщений" : "Что сделаем с Codex?"}</h2>
              <p>
                {!profiles.length ? "Откройте локальную папку или подключитесь к серверу по SSH."
                  : connection === "connecting" ? projectTitleOf(selectedProfile)
                  : connection !== "connected" ? "Подключитесь, чтобы открыть переписку или начать новую."
                  : activeThread ? "Напишите первое сообщение в поле ниже." : "Выберите переписку слева или напишите первое сообщение."}
              </p>
              {!profiles.length && <button className="primary-button" onClick={() => openProfile()}><Plus size={15} />Добавить проект</button>}
              {selectedProfile && (connection === "idle" || canCancelConnecting) && (
                <button ref={welcomeConnectionButtonRef} type="button" className="secondary-button welcome-connect"
                  disabled={!canCancelConnecting && !isSocketReady}
                  onKeyDown={event => { if (event.key === "Enter" && event.repeat) event.preventDefault(); }}
                  onClick={() => { if (canCancelConnecting) disconnect(); else connectProject(selectedProfile.id); }}>
                  {canCancelConnecting ? <X size={14} aria-hidden="true" /> : <Power size={14} aria-hidden="true" />}
                  {canCancelConnecting ? "Отменить подключение" : `Подключить «${projectTitleOf(selectedProfile)}»`}
                </button>
              )}
            </div>
          ) : (
            <>
              {olderCursor && activeThread && <button ref={historyEarlierRef} type="button" className="history-earlier"
                aria-disabled={olderPending || connection !== "connected"} aria-busy={olderPending || undefined}
                tabIndex={olderPending || connection !== "connected" ? -1 : undefined} onClick={loadOlderHistory}>
                {olderPending ? <Loader2 size={14} className="spin" /> : <History size={14} />}
                {olderPending ? "Загружаю историю…" : "Предыдущие сообщения"}
              </button>}
              {turnDisplay.map((turn, turnIndex) => (
                <section key={turn.id} className="turn-group">
                  {turn.user && (
                    <article className="message user">
                      <div className="message-avatar">{messageAvatarLabel.user}</div>
                      <div className="message-body">
                        <div className="message-head">
                          <span className="message-author">{messageRoleLabel.user}</span>
                        </div>
                        <MessageContent message={turn.user} />
                      </div>
                    </article>
                  )}

                  {turn.items.map((item, itemIndex) => {
                    if (item.type === "steps") {
                      const isOpen = Boolean(openStepGroups[item.id]);
                      // The trailing steps group of the most recent turn shows
                      // live timing (timer or the just-completed summary);
                      // historical groups show real per-turn duration when the
                      // restored Turn carried startedAt/completedAt, and fall
                      // back to the step-count label when it did not.
                      const isLatestStepsGroup =
                        turnIndex === turnDisplay.length - 1 && itemIndex === turn.items.length - 1;
                      const historicalDurationMs = item.messages.find(
                        (message) => message.turnDurationMs
                      )?.turnDurationMs;
                      const processingLabel = isLatestStepsGroup
                        ? isBusy
                          ? <>Обрабатываю…{preferences.showTaskTimer && <> <ElapsedTime start={taskStartedAt} end={null} format={formatProcessingDuration} /></>}</>
                          : lastTaskSummary
                            ? `Обработка заняла ${formatProcessingDuration(lastTaskSummary.elapsedMs)}`
                            : historicalDurationMs
                              ? `Обработка заняла ${formatProcessingDuration(historicalDurationMs)}`
                              : null
                        : historicalDurationMs
                          ? `Обработка заняла ${formatProcessingDuration(historicalDurationMs)}`
                          : null;
                      return (
                        <article key={item.id} className={`message assistant steps-message ${isOpen ? "open" : ""}`}>
                          <div className="message-avatar">C</div>
                          <section className={`steps-summary ${isOpen ? "open" : ""}`}>
                            <button
                              type="button"
                              className="steps-toggle"
                              aria-expanded={isOpen}
                              onClick={() =>
                                setOpenStepGroups((current) => ({
                                  ...current,
                                  [item.id]: !current[item.id]
                                }))
                              }
                            >
                              {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                              {processingLabel ? (
                                <span>{processingLabel}</span>
                              ) : (
                                <>
                                  <span>Ход работы</span>
                                  <small>{item.messages.length}</small>
                                </>
                              )}
                            </button>
                            {isOpen && (
                              <div className="steps-list">
                                {item.messages.map((message) => (
                                  <article key={message.id} className={`step-item ${message.role}`}>
                                    <span>{stepLabelOf(message)}</span>
                                    <p>{stepPreviewOf(message)}</p>
                                  </article>
                                ))}
                              </div>
                            )}
                          </section>
                        </article>
                      );
                    }

                    const { message } = item;
                    return (
                      <article key={message.id} className={`message ${message.role}`}>
                        <div className="message-avatar">
                          {message.role === "tool" ? <Terminal size={15} /> : messageAvatarLabel[message.role]}
                        </div>
                        <div className="message-body">
                          <div className="message-head">
                            <span className="message-author">{messageRoleLabel[message.role]}</span>
                            {message.title && <span className="message-title">{message.title}</span>}
                          </div>
                          <MessageContent message={message} />
                        </div>
                      </article>
                    );
                  })}

                  {turn.files.length > 0 && (
                    <article className="message assistant files-message">
                      <div className="message-avatar">
                        <FileText size={15} />
                      </div>
                      <div className="message-body files-body">
                        <div className="message-head">
                          <span className="message-author">Файлы</span>
                          <span className="message-title">{turn.files.length}</span>
                        </div>
                        <div className="file-summary-list">
                          {turn.files.map((file) => (
                            <ChangedFileButton key={file.key} file={file} siblings={turn.files} open={openChangedFile} />
                          ))}
                        </div>
                      </div>
                    </article>
                  )}
                </section>
              ))}
            </>
          )}
        </div>
        {!followingOutput && messages.length > 0 && <button type="button" className="follow-output" onClick={() => {
          followingRef.current = true;
          const transcript = transcriptRef.current;
          if (transcript) {
            transcript.focus({ preventScroll: true });
            transcript.scrollTop = transcript.scrollHeight;
          }
          setFollowingOutput(true);
        }}><ArrowDown size={14} />К последнему сообщению</button>}

        {showTaskStatus && (
          <div className={`task-status ${isBusy ? "working" : "done"}`}>
            <TaskStatusHeading activity={taskStatusLabel} outcome={finishedRun?.status} announce />
            <div className="task-status-metrics">
              {preferences.showTaskTimer && (
                <span>{taskTime}</span>
              )}
              {preferences.showTokenUsage && (
                <span>{taskTokenLabel}</span>
              )}
            </div>
            {turnPlan.length > 0 && <details className="agent-plan" open={planExpanded}
              onToggle={event => setPlanExpanded(event.currentTarget.open)}>
              <summary>План · {turnPlan.filter(step => step.status === "completed").length}/{turnPlan.length}</summary>
              <ol aria-label="План агента">{turnPlan.map((entry, i) => <li key={i} data-status={entry.status}>
                <span>{entry.status === "completed" ? "Готово" : entry.status === "inProgress" ? "В работе" : "В планах"}</span>{entry.step}
              </li>)}</ol>
            </details>}
          </div>
        )}

        {backgroundTask && <div className="queue-status" role="status">{compaction.pending.current
          ? "В другом чате идёт сжатие контекста." : "Задача выполняется в другом чате."} Здесь можно подготовить черновик.</div>}
        {taskQueue.length > 0 && (
          <div className="queue-status">
            <History size={15} />
            <span>В очереди {taskQueue.length}</span>
            <button
              type="button"
              className="queue-status-send-now"
              aria-disabled={isTaskStopping || undefined}
              onClick={stopCurrentTask}
              title="Остановить текущую задачу и сразу начать первую из очереди"
            >
              Прервать и отправить
            </button>
            <button type="button" onClick={event => {
              const returnFocus = event.currentTarget === document.activeElement;
              clearQueuedContext();
              if (returnFocus) composerInputRef.current?.focus({ preventScroll: true });
            }}>Вернуть в черновик</button>
          </div>
        )}

        <form className={`composer ${isBusy ? "working" : ""}`} onSubmit={submit}>
          <div
            ref={composerBoxRef}
            className="composer-box"
            onKeyDown={dismissMentionOnEscape}
            onDragOver={(event) => {
              if (!isComposerTextDrop(event.target, event.dataTransfer)) event.preventDefault();
            }}
            onDrop={(event) => {
              // Let the textarea choose the drop caret and preserve native undo.
              if (isComposerTextDrop(event.target, event.dataTransfer)) return;
              event.preventDefault();
              if (event.dataTransfer.files.length) void addFiles(event.dataTransfer.files);
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden-file-input"
              onChange={(event) => {
                if (event.target.files) void addFiles(event.target.files);
                event.currentTarget.value = "";
              }}
            />
            {connection === "connected" && selectedProfileId && fileMentionQuery && (
              <FileMentionPicker key={JSON.stringify([composerKey, fileMentionQuery])}
                profileId={selectedProfileId} password={sessionPasswords[selectedProfileId] || undefined}
                passwordEndpoint={temporarySecrets[selectedProfileId]?.endpoint}
                query={fileMentionQuery} onChoose={applyFileMention} />
            )}

            {skillPickerOpen && (
              <div className="composer-suggest mention-suggest skill-suggest">
                {catalog.phase === "failed" && catalog.profile === selectedProfileId ? (<>
                  <span className="suggest-empty" role="status">Не удалось загрузить список навыков.</span>
                  <button type="button" onClick={() => loadSkills(true)}>Повторить поиск</button>
                </>) : !skills ? (
                  <span className="suggest-loading" role="status"><Loader2 size={14} className="spin" /> Загружаю навыки</span>
                ) : skillMentionResults.length === 0 ? (
                  <span className="suggest-empty" role="status">Навыки не найдены</span>
                ) : (
                  skillMentionResults.map((skill) => (
                    <button key={skill.path} type="button" onClick={() => applySkillMention(skill)}>
                      <Sparkles size={14} />
                      <span>
                        {skill.name}
                        {(skill.shortDescription || skill.description) && (
                          <small>{skill.shortDescription || skill.description}</small>
                        )}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            {attachments.length > 0 && (
              <div className="attachment-strip" role="group" aria-label="Вложения черновика">
                {attachments.map((attachment) => (
                  <ComposerAttachmentChip key={attachment.id} attachment={attachment}
                    label={attachmentLabel(attachment, attachments)} siblings={attachments} remove={removeAttachment} renderLayer={renderLayer} />
                ))}
              </div>
            )}

            {(readingFiles || attachmentNotice) && <div className="attachment-notice" role="status">
              {readingFiles ? "Читаю вложения…" : attachmentNotice}
            </div>}
            {steerNotice && <div className="attachment-notice steer-notice" role={steerNotice.phase === "failed" ? "alert" : "status"}>{steerNotice.text}</div>}
            {reviewErrors[composerKey] && <div className="attachment-notice" role="alert">Не удалось запустить ревью: {reviewErrors[composerKey]}</div>}
            <textarea
              ref={composerInputRef}
              value={input}
              onChange={(event) => {
                const text = event.currentTarget.value;
                draftSelection.remember(event.currentTarget, text);
                turnSteering.edit(composerKey);
                if (dismissedSlash) setDismissedSlash(null);
                setInput(text);
                mentions.refresh();
              }}
              onFocus={event => draftSelection.restoreOnFocus(event.currentTarget)}
              onPointerDown={event => { if (event.button === 0) draftSelection.followPointer(); }}
              onBlur={event => {
                draftSelection.remember(event.currentTarget);
                dismissSlashOnBlur(event);
              }}
              onSelect={event => {
                draftSelection.remember(event.currentTarget);
                mentions.refresh();
              }}
              placeholder={connection === "connected" ? "Напишите задачу Codex..." : "Сначала подключитесь к проекту"}
              disabled={connection !== "connected"}
              rows={1}
              onPaste={(event) => {
                if (event.clipboardData.files.length > 0) {
                  event.preventDefault();
                  void addFiles(event.clipboardData.files);
                }
              }}
              onKeyDown={(event) => {
                if (handleSlashSuggestionKey(event)) return;
                if (preferencesRef.current.enterToSend && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                  event.preventDefault();
                  // A button can hand focus back before the user releases Enter.
                  if (!event.repeat) submit(event);
                }
              }}
            />
            {slashSuggestionsOpen && (
              <div ref={slashSuggestionsRef} className="composer-suggest slash-suggest" role="group" aria-label="Подсказки команд"
                onBlur={dismissSlashOnBlur} onKeyDown={handleSlashSuggestionKey}>
                {visibleSlashCommands.map(item => (
                  <button key={item.command} type="button" onClick={() => chooseSlashSuggestion(item.command)}>
                    <code>{item.command}</code>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="composer-controls" onClick={(event) => event.stopPropagation()}>
              <button
                type="button"
                className="composer-icon-button"
                disabled={connection !== "connected"}
                onClick={() => fileInputRef.current?.click()}
                title="Прикрепить файл или изображение"
              >
                <Paperclip size={15} />
              </button>
              <div className="composer-toggles">
                <div className="composer-menu-anchor" onKeyDown={event => {
                  if (!isComposerMenuOpen || event.key !== "Escape" || event.defaultPrevented ||
                    event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                  event.preventDefault();
                  event.stopPropagation();
                  finishComposerChoice();
                }}>
                  <button
                    type="button"
                    ref={composerSettingsButtonRef}
                    aria-expanded={isComposerMenuOpen}
                    className={`composer-control composer-settings-control ${isComposerMenuOpen ? "active" : ""}`}
                    onClick={toggleComposerMenu}
                    title="Модель и режим ответа"
                  >
                    <Gauge size={14} />
                    {selectedModelLabel && <span>{selectedModelLabel}</span>}
                    <span>{selectedReasoningLabel}</span>
                    <ChevronDown size={13} />
                  </button>
                  {isComposerMenuOpen && (
                    <div ref={composerSettingsPopoverRef} className="composer-popover settings-popover">
                      <div className="settings-popover-compact-head">
                        <strong>Модель и режим ответа</strong>
                        <button type="button" className="composer-icon-button" onClick={finishComposerChoice}
                          aria-label="Закрыть выбор модели" title="Закрыть выбор модели"><X size={15} /></button>
                      </div>
                      <div className="settings-popover-body">
                        <section className="popover-section">
                          <div className="popover-section-head">
                            <Brain size={14} />
                            <span>Рассуждение</span>
                          </div>
                          {availableReasoningOptions.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              className="popover-option"
                              onClick={() => {
                                finishComposerChoice();
                                void updatePreferences({ reasoningLevel: option.value });
                              }}
                            >
                              <span>{option.label}</span>
                              {reasoningLevel === option.value && <Check size={15} />}
                            </button>
                          ))}
                        </section>

                        <section className="popover-section">
                          <button
                            type="button"
                            className={`popover-disclosure ${openComposerSubmenu === "model" ? "open" : ""}`}
                            aria-expanded={openComposerSubmenu === "model"}
                            onClick={() =>
                              setOpenComposerSubmenu((current) =>
                                current === "model" ? null : "model"
                              )
                            }
                          >
                            <span className="popover-disclosure-title">
                              <Gauge size={14} />
                              <span>Модель</span>
                            </span>
                            <span className="popover-current">
                              {selectedModelOption?.label || selectedModelValue.replace(/^gpt-/, "") || "по умолчанию"}
                            </span>
                            {openComposerSubmenu === "model" ? (
                              <ChevronDown size={15} />
                            ) : (
                              <ChevronRight size={15} />
                            )}
                          </button>
                          {openComposerSubmenu === "model" && (
                            <div className="popover-nested">
                              {modelOptions.map((option) => (
                                <button
                                  key={option.value || "default"}
                                  type="button"
                                  className="popover-option"
                                  onClick={() => void updateSelectedModel(option.value)}
                                >
                                  <span>{option.label}</span>
                                  {selectedModelValue === option.value && <Check size={15} />}
                                </button>
                              ))}
                            </div>
                          )}
                        </section>

                        <section className="popover-section">
                          <button
                            type="button"
                            className={`popover-disclosure ${openComposerSubmenu === "speed" ? "open" : ""}`}
                            aria-expanded={openComposerSubmenu === "speed"}
                            onClick={() =>
                              setOpenComposerSubmenu((current) =>
                                current === "speed" ? null : "speed"
                              )
                            }
                          >
                            <span className="popover-disclosure-title">
                              <Zap size={14} />
                              <span>Скорость</span>
                            </span>
                            <span className="popover-current">{selectedSpeedLabel}</span>
                            {openComposerSubmenu === "speed" ? (
                              <ChevronDown size={15} />
                            ) : (
                              <ChevronRight size={15} />
                            )}
                          </button>
                          {openComposerSubmenu === "speed" && (
                            <div className="popover-nested">
                              {availableSpeedOptions.map((option) => (
                                <button
                                  key={option.value}
                                  type="button"
                                  className="popover-option stacked"
                                  onClick={() => {
                                    finishComposerChoice();
                                    void updatePreferences({ responseSpeed: option.value });
                                  }}
                                >
                                  <span>{option.label}</span>
                                  <small>{option.description}</small>
                                  {responseSpeed === option.value && <Check size={15} />}
                                </button>
                              ))}
                            </div>
                          )}
                        </section>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {isBusy ? (
                <>
                  {activeThread && activeTaskIdentityRef.current.turnId && input.trim() && !attachments.length && <button type="button"
                    className="steer-button" disabled={!canSend} title="Передать уточнение в текущий шаг без остановки"
                    onClick={() => {
                      const turnId = activeTaskIdentityRef.current.turnId;
                      if (!turnId || activeTaskIdentityRef.current.threadId !== activeThread.id) return;
                      const id = turnSteering.begin(composerKey, activeThread.id, turnId, input);
                      if (id !== null) send({ type: "steerTurn", viewId: id, threadId: activeThread.id, expectedTurnId: turnId, text: input });
                    }}>{steering ? "Передаю…" : "Уточнить"}</button>}
                  <button className="send-button queue" disabled={!canSend} title={sendButtonLabel}>
                    <ArrowUp size={15} />
                  </button>
                  <button type="button" className="send-button stop" aria-disabled={isTaskStopping || undefined} onClick={stopCurrentTask} title="Остановить">
                    <Square size={15} />
                  </button>
                </>
              ) : (
                <button className="send-button" disabled={!canSend} title={sendButtonLabel}>
                  <ArrowUp size={17} />
                </button>
              )}
            </div>
          </div>
        </form>

        {isResponseInspectorOpen && (
          <aside className="response-inspector" aria-label="Детали текущей задачи">
            <header className="response-inspector-head">
              <div>
                <Sparkles size={15} />
                <strong>Детали задачи</strong>
              </div>
              <button
                type="button"
                onClick={() => setResponseInspectorOpen(false)}
                title="Закрыть детали"
                aria-label="Закрыть детали"
              >
                <X size={15} />
              </button>
            </header>

            <section className="inspector-status">
              <span className={`inspector-status-dot ${isBusy ? "running" : ""}`} aria-hidden="true" />
              <div>
                <strong>{isBusy ? "Выполняется" : finishedRun?.status === "completed" ? "Завершено" : taskStatusLabel}</strong>
                <small>{isBusy ? taskStatusLabel : finishedRun?.title || "Задача не запущена"}</small>
              </div>
              {preferences.showTaskTimer && (isBusy || finishedRun) && <time>{taskTime}</time>}
            </section>

            <section className="inspector-section inspector-metrics">
              <div><span>Файлы</span><strong>{inspectorFiles?.length ?? recordedRun?.metrics?.filesChanged ?? "—"}</strong></div>
              <div><span>Проверки</span><strong>{isBusy ? taskCommandsRef.current.filter(command => isTestLikeCommand(command.command)).length :
                lastTaskSummary?.tests.length ?? (inspectorCommandCount === 0 ? 0 : "—")}</strong></div>
              <div><span>Команды</span><strong>{inspectorCommandCount ?? "—"}</strong></div>
              <div><span>Токены</span><strong>{visibleTokens?.total?.toLocaleString("ru") ?? "--"}</strong></div>
            </section>

            <section className="inspector-section inspector-context">
              <h3>Контекст</h3>
              <dl>
                <div><dt>Проект</dt><dd>{selectedProfile ? projectTitleOf(selectedProfile) : "не выбран"}</dd></div>
                <div><dt>Путь</dt><dd>{selectedProfile?.projectPath || "--"}</dd></div>
                <div><dt>Модель</dt><dd>{selectedModelOption?.label || "по умолчанию"}</dd></div>
                <div><dt>Рассуждение</dt><dd>{selectedReasoningLabel}</dd></div>
              </dl>
            </section>

            {inspectorFiles?.length ? (
              <section className="inspector-section inspector-files">
                <h3>Изменения</h3>
                {inspectorFiles.slice(0, 8).map((file) => (
                  <ChangedFileButton key={file.key} inspector file={file} siblings={inspectorFiles} open={openChangedFile} />
                ))}
              </section>
            ) : null}

            {isBusy && (
              <button type="button" className="danger-button inspector-stop" aria-disabled={isTaskStopping || undefined} onClick={stopCurrentTask}>
                <Square size={13} aria-hidden="true" />
                Остановить задачу
              </button>
            )}
          </aside>
        )}

        {preferences.showDiagnostics && logs.length > 0 && (
          <details className="diagnostics">
            <summary>Журнал</summary>
            {logs.map(entry => (
              <code key={entry.id}>{entry.text}</code>
            ))}
          </details>
        )}
      </section>

      {isProfileOpen && renderLayer(
        <DialogBackdrop label="Проект" dismiss={savingProfile ? undefined : closeProfileEditor}>
          <form className="profile-modal" onSubmit={saveDraft}>
            <div className="modal-head">
              <h2>{editingProfile ? "Проект" : "Новый проект"}</h2>
              <button type="button" className="icon-button" disabled={savingProfile} onClick={closeProfileEditor} aria-label="Закрыть форму проекта">
                <X size={16} />
              </button>
            </div>

            <label>
              Название проекта
              <input
                value={draft.name}
                onChange={(event) => updateDraft({ name: event.target.value })}
                placeholder="Мой проект"
                autoComplete="organization"
              />
              <small>Если оставить пустым, имя возьмется из выбранной папки.</small>
            </label>

            <label>
              Где работать
              <select
                value={draft.mode}
                onChange={(event) => updateDraft(
                  { mode: event.target.value as ProfileDraft["mode"] },
                  true
                )}
              >
                <option value="ssh">На сервере</option>
                <option value="local">На этом компьютере</option>
              </select>
            </label>

            {draft.mode === "ssh" && (
              <>
                <div>
                  <label>
                    Сервер
                    <input
                      ref={sshTargetInput}
                      value={draft.sshTarget}
                      onChange={(event) => updateDraft({ sshTarget: event.target.value }, true)}
                      placeholder="user@example.org"
                      autoComplete="username"
                      aria-invalid={Boolean(sshTargetError) || undefined}
                      aria-describedby={sshTargetError ? "profile-ssh-target-error" : undefined}
                    />
                  </label>
                  {sshTargetError && <p id="profile-ssh-target-error" className="profile-field-error" role="alert">{sshTargetError}</p>}
                </div>
                <label>
                  <span id="profile-ssh-password-label">Пароль</span>
                  <div className="password-field">
                    <KeyRound size={15} aria-hidden="true" />
                    <input
                      type="password"
                      value={draft.password ?? ""}
                      onChange={(event) => updateDraft({ password: event.target.value }, true)}
                      placeholder={draftHasStoredSecret ? "Сохранён · введите новый для замены" : "Пароль SSH"}
                      autoComplete="current-password"
                      aria-labelledby="profile-ssh-password-label"
                      aria-describedby="profile-ssh-password-hint"
                    />
                  </div>
                  <small id="profile-ssh-password-hint" role="status">{profileSecretHint}</small>
                </label>
                <details className="advanced-details">
                  <summary>Параметры SSH</summary>
                  <div className="two-fields">
                    <div>
                      <label>
                        Порт
                        <input
                          ref={sshPortInput}
                          type="number"
                          step="any"
                          value={draft.port ?? ""}
                          onChange={(event) => updateDraft(
                            { port: event.target.value ? event.target.valueAsNumber : undefined },
                            true
                          )}
                          placeholder="22"
                          autoComplete="off"
                          aria-invalid={Boolean(sshPortError) || undefined}
                          aria-describedby={sshPortError ? "profile-ssh-port-error" : undefined}
                        />
                      </label>
                      {sshPortError && <p id="profile-ssh-port-error" className="profile-field-error" role="alert">{sshPortError}</p>}
                    </div>
                    <label>
                      Ключ SSH
                      <input
                        value={draft.identityFile ?? ""}
                        onChange={(event) => updateDraft({ identityFile: event.target.value }, true)}
                        placeholder="~/.ssh/id_ed25519"
                        autoComplete="off"
                      />
                    </label>
                  </div>
                </details>
              </>
            )}

            <label>
              Папка проекта
              <div className="folder-picker">
                <div className="folder-path-row">
                  <input
                    value={draft.projectPath}
                    onChange={(event) => updateDraft({ projectPath: event.target.value })}
                    placeholder={draft.mode === "ssh" ? "/srv/my-project" : "~/Projects/my-project"}
                    autoComplete="off"
                    required
                  />
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={event => void loadDirectories(event.currentTarget)}
                    aria-disabled={isDirectoryLoading}
                    tabIndex={isDirectoryLoading ? -1 : undefined}
                  >
                    {isDirectoryLoading ? <Loader2 size={15} className="spin" /> : <FolderOpen size={15} />}
                    Выбрать папку
                  </button>
                </div>

                <div className="quick-paths">
                  <button type="button" onClick={event => void loadDirectories(event.currentTarget, "~")}>~</button>
                  {draft.mode === "ssh" && <>
                    <button type="button" onClick={event => void loadDirectories(event.currentTarget, "/var/www")}>/var/www</button>
                    <button type="button" onClick={event => void loadDirectories(event.currentTarget, "/home")}>/home</button>
                  </>}
                  {recentProjectPaths.slice(0, 4).map((recentPath) => (
                    <button key={recentPath} type="button" onClick={event => void loadDirectories(event.currentTarget, recentPath)}>
                      {recentPath}
                    </button>
                  ))}
                </div>

                {directoryError && <div className="folder-error">{directoryError}</div>}

                <div className="folder-browser" aria-busy={isDirectoryLoading || undefined}>
                  <div className="folder-browser-head">
                    <button
                      type="button"
                      onClick={event => directoryListing?.parentPath && void loadDirectories(event.currentTarget, directoryListing.parentPath)}
                      aria-disabled={!directoryListing?.parentPath || isDirectoryLoading}
                      tabIndex={!directoryListing?.parentPath || isDirectoryLoading ? -1 : undefined}
                      title="На уровень выше"
                    >
                      <ArrowLeft size={14} />
                    </button>
                    <span>{directoryListing?.currentPath || "Выберите папку"}</span>
                    <button
                      type="button"
                      onClick={event => void loadDirectories(event.currentTarget, directoryListing?.currentPath)}
                      aria-disabled={!directoryListing || isDirectoryLoading}
                      tabIndex={!directoryListing || isDirectoryLoading ? -1 : undefined}
                      title="Обновить"
                    >
                      <RefreshCw size={14} className={isDirectoryLoading ? "spin" : ""} />
                    </button>
                  </div>

                  {directoryListing && (
                    <div ref={currentDirectoryRef} className="folder-current" tabIndex={-1}
                      role="group" aria-label={`Текущая папка: ${directoryListing.currentPath}`}>
                      <FolderOpen size={15} />
                      <span>{directoryListing.currentPath}</span>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => updateDraft({
                          name: draft.name.trim() ? draft.name : basenameOf(directoryListing.currentPath),
                          projectPath: directoryListing.currentPath
                        })}
                      >
                        <Check size={14} />
                        Выбрать
                      </button>
                    </div>
                  )}

                  <div className="folder-list">
                    {directoryListing ? (
                      directoryListing.entries.length > 0 ? (
                        directoryListing.entries.map((entry) => (
                          <button
                            key={entry.path}
                            type="button"
                            className="folder-row"
                            onClick={event => void loadDirectories(event.currentTarget, entry.path)}
                          >
                            <Folder size={15} />
                            <span>{entry.name}</span>
                            <small className={entry.isGit || entry.hasPackageJson ? "folder-badges" : "folder-badges empty"}>
                              {entry.isGit && "git"}
                              {entry.isGit && entry.hasPackageJson && " · "}
                              {entry.hasPackageJson && "app"}
                            </small>
                          </button>
                        ))
                      ) : (
                        <div className="folder-empty">Подпапок нет. Можно сохранить эту папку.</div>
                      )
                    ) : (
                      <div className="folder-empty folder-empty-action">
                        <span>Папки появятся здесь.</span>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={event => void loadDirectories(event.currentTarget)}
                          aria-disabled={isDirectoryLoading}
                          tabIndex={isDirectoryLoading ? -1 : undefined}
                        >
                          {isDirectoryLoading ? <Loader2 size={15} className="spin" /> : <FolderOpen size={15} />}
                          Открыть список
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </label>

            <details className="advanced-details">
              <summary>Параметры Codex</summary>
              <div className="two-fields">
                <label>
                  Команда Codex
                  <input
                    ref={codexCommandInput}
                    value={draft.codexBin}
                    onChange={(event) => updateDraft({ codexBin: event.target.value })}
                    placeholder="codex"
                    autoComplete="off"
                  />
                </label>
                <label>
                  Модель
                  <select
                    value={draft.model ?? ""}
                    onChange={(event) => updateDraft({ model: event.target.value || undefined })}
                  >
                    {modelOptions.map((option) => (
                      <option key={option.value || "default"} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                    {draft.model && !modelOptions.some((option) => option.value === draft.model) && (
                      <option value={draft.model}>{draft.model}</option>
                    )}
                  </select>
                </label>
              </div>

              <label>
                Команда установки/обновления Codex
                <input
                  value={draft.updateCommand ?? ""}
                  onChange={(event) => updateDraft({ updateCommand: event.target.value })}
                  placeholder={preferences.defaultUpdateCommand}
                  autoComplete="off"
                />
              </label>

              <label>
                Быстрые команды проекта
                <textarea
                  ref={quickCommandsInput}
                  aria-label="Быстрые команды проекта" aria-describedby="quick-commands-hint" aria-invalid={tooManyQuickCommands}
                  value={(draft.quickCommands ?? []).join("\n")}
                  onChange={(event) => updateDraft({
                    quickCommands: event.target.value.split(/\r?\n/)
                  })}
                  placeholder={"git status --short\nnpm test\nnpm run build"}
                  rows={3}
                />
                <small id="quick-commands-hint" aria-live="polite">
                  {tooManyQuickCommands
                    ? `Сейчас ${quickCommandCount} разных команд. Оставьте не больше ${MAX_QUICK_COMMANDS}, чтобы сохранить проект.`
                    : `По одной команде на строку. Можно сохранить до ${MAX_QUICK_COMMANDS} разных команд.`}
                </small>
              </label>

              <div className="two-fields">
                <label>
                  Подтверждения
                  <select
                    value={draft.approvalPolicy}
                    onChange={(event) => updateDraft({ approvalPolicy: event.target.value as ProfileDraft["approvalPolicy"] })}
                  >
                    <option value="never">не спрашивать</option>
                    <option value="on-request">спрашивать при необходимости</option>
                    <option value="on-failure">спрашивать после ошибки</option>
                    <option value="untrusted">строгий режим</option>
                  </select>
                </label>
                <label>
                  Доступ к файлам
                  <select
                    value={draft.sandboxMode}
                    onChange={(event) => updateDraft({ sandboxMode: event.target.value as ProfileDraft["sandboxMode"] })}
                  >
                    <option value="danger-full-access">полный доступ</option>
                    <option value="workspace-write">запись в проекте</option>
                    <option value="read-only">только чтение</option>
                  </select>
                </label>
              </div>
            </details>

            <div className="profile-form-footer" ref={profileFooterRef}>
              {profileSaveError && <p id="profile-save-error" className="profile-save-error" role="alert">{profileSaveError}</p>}
              {profileHasLaterEdits && <p className="profile-save-notice" role="status">Проект сохранён. Чтобы применить новые правки, нажмите «Сохранить» ещё раз.</p>}
              <div className="modal-actions">
                {editingProfile && (
                  <button
                    type="button"
                    className="danger-button"
                    disabled={savingProfile}
                    onClick={() => {
                      setDeletingProfile(editingProfile);
                      closeProfileEditor();
                    }}
                  >
                    <Trash2 size={15} />
                    Удалить
                  </button>
                )}
                <button type="submit" className="primary-button" aria-disabled={savingProfile}
                  aria-describedby={profileSaveError ? "profile-save-error" : undefined}>{savingProfile ? "Сохраняю…" : "Сохранить"}</button>
              </div>
            </div>
          </form>
        </DialogBackdrop>
      )}

      {showHiddenChats && renderLayer(
        <HiddenChatsDialog project={projectTitleOf(selectedProfile)} close={closeHiddenChats} restore={restoreHiddenThread}
          chats={hiddenThreadIds.map(id => {
            const thread = threads.find(item => item.id === id) ?? searchIndex.find(item => item.id === id);
            const tab = workspaceState.openTabs.find(item => item.profileId === selectedProfileId && item.threadId === id);
            return { id, title: threadMetadata[id].title || (thread ? titleOf(thread) : tab?.title) || id,
              notice: hiding.notices[workspaceChatKey(selectedProfileId, id)] };
          })} />
      )}

      {renamingThread && renderLayer(
        <DialogBackdrop label="Переименовать чат" dismiss={() => { if (!renamePending.current) setRenamingThread(null); }}>
          <form className="profile-modal chat-modal" onSubmit={saveThreadTitle} aria-busy={savingTitle}>
            <div className="modal-head">
              <div>
                <h2>Переименовать чат</h2>
                <p>{renamingThread.cwd || selectedProfile?.projectPath}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Закрыть" disabled={savingTitle} onClick={() => setRenamingThread(null)}>
                <X size={16} />
              </button>
            </div>
            <label>
              Название
              <input
                value={renameValue}
                ref={renameInputRef}
                onChange={(event) => { setRenameValue(event.target.value); setRenameError(""); }}
                aria-describedby={renameError ? "chat-rename-error" : undefined}
                aria-invalid={Boolean(renameError && !renameValue.trim())}
                readOnly={savingTitle}
                autoComplete="off"
              />
            </label>
            {renameError && <p className="profile-save-error" id="chat-rename-error" role="alert">{renameError}</p>}
            <div className="modal-actions">
              <button type="button" className="secondary-button" disabled={savingTitle} onClick={() => setRenamingThread(null)}>
                Отмена
              </button>
              <button type="submit" className="primary-button" disabled={savingTitle}>
                {savingTitle ? "Сохраняю…" : "Сохранить"}
              </button>
            </div>
          </form>
        </DialogBackdrop>
      )}

      {deletingThread && renderLayer(
        <DialogBackdrop label="Удалить чат" dismiss={() => setDeletingThread(null)}>
          <div className="profile-modal chat-modal confirm-modal">
            <div className="modal-head">
              <div className="confirm-thread-title">
                <h2>Удалить чат?</h2>
                <p>{displayTitleOf(deletingThread, threadMetadata[deletingThread.id])}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Отменить удаление чата" onClick={() => setDeletingThread(null)}>
                <X size={16} />
              </button>
            </div>
            <dl className="confirm-thread-details" aria-label="Сведения о чате">
              <dt>Обновлён</dt><dd>{formatDate(deletingThread.updatedAt)}</dd>
              <dt>Источник</dt><dd>{deletingThread.source || "Не указан"}</dd>
            </dl>
            <p className="confirm-copy">
              Чат будет удален из локального списка и Codex-хранилища на сервере.
              Действие нельзя отменить.
            </p>
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => setDeletingThread(null)}>
                Отмена
              </button>
              <button type="button" className="danger-button strong" onClick={() => void confirmDeleteThread()}>
                <Trash2 size={15} />
                Удалить
              </button>
            </div>
          </div>
        </DialogBackdrop>
      )}

      {approvalRequest && renderLayer(
        <DialogBackdrop key={JSON.stringify(approvalRequest.requestId)}
          label={mcpElicitation ? "Запрос данных MCP" : "Запрос подтверждения"} className="modal-backdrop approval-backdrop">
          <section className={mcpElicitation ? "profile-modal approval-modal mcp-elicitation-modal" : "profile-modal approval-modal"}>
            <div className="modal-head">
              <div>
                <h2>{mcpElicitation?.kind === "url" ? "Ссылка от MCP-сервера" : approvalTitle(approvalRequest.method)}</h2>
                <p>
                  {approvalRequest.source.projectPath || "Проект не указан"}
                  {approvalRequests.length > 1 ? ` · ещё ${approvalRequests.length - 1}` : ""}
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Отклонить запрос" title="Отклонить запрос" onClick={() => respondApproval("decline")}>
                <X size={16} />
              </button>
            </div>
            <dl className="approval-source" aria-label="Источник запроса">
              {mcpElicitation && <><dt>MCP-сервер</dt><dd><bdi dir="auto">{mcpElicitation.serverName || "Имя не передано"}</bdi></dd></>}
              <dt>Чат</dt>
              <dd title={approvalRequest.source.threadId}>{approvalRequest.source.chat || "Сервер не указал чат"}</dd>
              {approvalRequest.source.task ? <><dt>Задача</dt><dd>{approvalRequest.source.task}</dd></> :
                approvalRequest.source.turnId && <><dt>Ход</dt><dd>{approvalRequest.source.turnId}</dd></>}
            </dl>
            {mcpElicitation ? (
              <McpElicitationPanel request={mcpElicitation} onAccept={content => respondApproval("accept", content)}
                onDecline={() => respondApproval("decline")} onCancel={() => respondApproval("cancel")} />
            ) : <>
              {typeof commandApprovalReason === "string" && commandApprovalReason.trim() && (
                <div className="approval-meta approval-reason">
                  <span>Причина запроса</span>
                  <p>{commandApprovalReason}</p>
                </div>
              )}
              <div className="approval-body">
                <ShieldAlert size={18} />
                <pre>{approvalBody(approvalRequest)}</pre>
              </div>
              {approvalRequest.params?.cwd && (
                <div className="approval-meta">
                  <span>Рабочая папка</span>
                  <code>{approvalRequest.params.cwd}</code>
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => respondApproval("decline")}>
                  Отклонить
                </button>
                <button type="button" className="secondary-button" onClick={() => respondApproval("cancel")}>
                  Остановить задачу
                </button>
                {!approvalRequest.method.includes("permissions") && (
                  <button type="button" className="secondary-button" onClick={() => respondApproval("acceptForSession")}>
                    Разрешить на сессию
                  </button>
                )}
                <button type="button" className="primary-button" onClick={() => respondApproval("accept")}>
                  <Check size={15} />
                  Разрешить
                </button>
              </div>
            </>}
          </section>
        </DialogBackdrop>
      )}

      {diffPanel.open && renderLayer(
        <DialogBackdrop label="Изменения" className="modal-backdrop panel-backdrop" dismiss={diffPanel.close}>
          <section className="profile-modal wide-panel">
            <div className="modal-head">
              <div>
                <h2>Изменения</h2>
                <p title={diffPanel.caption || selectedProfile?.projectPath}>{diffPanel.caption || selectedProfile?.projectPath}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Закрыть изменения" onClick={diffPanel.close}>
                <X size={16} />
              </button>
            </div>
            {diffPanel.loading ? (
              <div className="panel-loading">
                <Loader2 size={18} className="spin" />
                Читаю diff
              </div>
            ) : diffPanel.error ? (
              <div className="folder-error">{diffPanel.error}</div>
            ) : (
              <div className="diff-viewer">
                <section>
                  <h3>Статус</h3>
                  <pre className="diff-status">{diffStatus || "Изменений нет."}</pre>
                </section>
                {diffParts.map((part, i) => {
                  const mixed = diffParts.length > 1;
                  const patchName = !mixed ? "patch" : part.id === "index" ? "patch из индекса" : "локальный patch";
                  const retryName = !mixed ? "patch" : part.id === "index" ? "patch из индекса" : "локального patch";
                  return (
                    <section key={part.id} aria-label={part.title}>
                      <div className="diff-head">
                        <h3>{part.title}</h3>
                        <FeedbackCopyButton label={`Копировать ${patchName}`} retryLabel={`Повторить копирование ${retryName}`}
                          className="secondary-button" disabled={!part.patch}
                          describedBy={showPatchScope ? "diff-scope-note" : undefined}
                          copy={() => navigator.clipboard.writeText(part.patch)} />
                      </div>
                      {showPatchScope && i === 0 && <p className="diff-scope-note" id="diff-scope-note">
                        {mixed ? "Файлы с пометкой ?? не входят в эти патчи." : "Файлы с пометкой ?? не входят в общий patch."}
                        {" "}Откройте новый файл отдельно, чтобы посмотреть его изменения.
                      </p>}
                      {(part.patch || !showPatchScope) && <div className="diff-lines"
                        role={part.patch ? "region" : undefined}
                        aria-label={part.patch ? `Патч: ${part.title}` : undefined}
                        tabIndex={part.patch ? 0 : undefined}>
                        {part.patch ? part.lines.map((line, index) => (
                          <code key={index} className={line.tone}>{line.text || " "}</code>
                        )) : <code>{diffHasUntracked
                          ? "Файл вне индекса. Предпросмотр доступен для отдельного обычного файла до 120 000 байт и 2 000 строк."
                          : "Diff пустой."}</code>}
                      </div>}
                    </section>
                  );
                })}
              </div>
            )}
          </section>
        </DialogBackdrop>
      )}

      {healthPanel.open && renderLayer(
        <DialogBackdrop label="Проверка проекта" className="modal-backdrop panel-backdrop" dismiss={healthPanel.close}>
          <section className="profile-modal wide-panel">
            <div className="modal-head">
              <div>
                <h2>Проверка проекта</h2>
                <p>{selectedProfile?.projectPath || "Проект не выбран"}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Закрыть проверку проекта" onClick={healthPanel.close}>
                <X size={16} />
              </button>
            </div>
            {healthPanel.loading ? (
              <div className="panel-loading">
                <Loader2 size={18} className="spin" />
                Проверяю проект
              </div>
            ) : healthPanel.error ? (
              <div className="folder-error">{healthPanel.error}</div>
            ) : healthPanel.result && (
              <>
                <div className="diagnostic-list">
                  {healthPanel.result.diagnostics.map((item) => (
                    <div key={item.id} className={`diagnostic-row ${item.status}`}>
                      <Circle size={8} fill="currentColor" />
                      <div>
                        <strong>{item.label}</strong>
                        <span>{item.detail}</span>
                      </div>
                      <small>{diagnosticStatusLabel(item.status)}</small>
                    </div>
                  ))}
                </div>
                <div className="health-grid">
                  <div><span>Git</span><strong>{healthPanel.result.isGit ? "есть" : "нет"}</strong></div>
                  <div><span>Изменения</span><strong>{healthPanel.result.dirtyFiles || "--"}</strong></div>
                  <div><span>package.json</span><strong>{healthPanel.result.packageJson ? "есть" : "нет"}</strong></div>
                  <div><span>Пакетный менеджер</span><strong>{healthPanel.result.packageManager}</strong></div>
                  <div><span>Проверки</span><strong>{healthPanel.result.availableChecks.length || "--"}</strong></div>
                  <div><span>Скрипты</span><strong>{healthPanel.result.scripts.length || "--"}</strong></div>
                </div>
                <div className="health-actions">
                  <button type="button" className="secondary-button" onClick={() => void openProjectDiff()}>
                    <FileText size={15} />
                    Diff
                  </button>
                  {healthPanel.result.availableChecks.slice(0, 4).map((script) => (
                    <button key={script} type="button" className="secondary-button" onClick={() => openProjectCommands(packageScriptCommand(healthPanel.result?.packageManager || "npm", script))}>
                      <Terminal size={15} />
                      {script}
                    </button>
                  ))}
                </div>
                <div className="health-sections">
                  {healthPanel.result.sections.map((section) => (
                    <details key={section.title} open={["git", "checks"].includes(section.title)}>
                      <summary>{section.title}</summary>
                      <pre>{section.body || "пусто"}</pre>
                    </details>
                  ))}
                </div>
              </>
            )}
          </section>
        </DialogBackdrop>
      )}

      {commandRunner.visible && renderLayer(
        <DialogBackdrop label="Команды проекта" className="modal-backdrop panel-backdrop" dismiss={commandRunner.close}>
          <section className="profile-modal command-runner-panel" onKeyDown={event => {
            if (event.key === "Enter" && event.repeat && event.target instanceof HTMLButtonElement) event.preventDefault();
          }}>
            <div className="modal-head">
              <div>
                <h2>Команды проекта</h2>
                <p>{selectedProfile?.projectPath || "Проект не выбран"}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Закрыть команды проекта" onClick={commandRunner.close}>
                <X size={16} />
              </button>
            </div>
            <div className="quick-command-list">
              {quickCommands.map((command) => (
                <button key={command} type="button" aria-disabled={commandRunner.running} onClick={() => void runProjectCommand(command)}>
                  <Terminal size={14} />
                  {command}
                </button>
              ))}
            </div>
            <label>
              Команда
              <textarea
                rows={3}
                spellCheck={false}
                value={commandRunner.command}
                readOnly={commandRunner.running}
                onChange={(event) => commandRunner.edit(event.target.value)}
                placeholder="git status --short"
                autoComplete="off"
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="primary-button" onClick={() => void runProjectCommand()} disabled={!commandRunner.command.trim()} aria-disabled={commandRunner.running || !commandRunner.command.trim()}>
                {commandRunner.running ? <Loader2 size={15} className="spin" /> : <Terminal size={15} />}
                {commandRunner.running ? "Выполняется…" : "Запустить"}
              </button>
            </div>
            {commandRunner.error && <div className="folder-error" role="alert">Команда «{commandRunner.lastCommand}»: {commandRunner.error}</div>}
            {commandRunner.result && (
              <div className="command-result">
                <div>
                  <span>Команда</span>
                  <code>{commandRunner.lastCommand}</code>
                  <span>exit code</span>
                  <strong>{commandRunner.result.exitCode ?? "--"}</strong>
                </div>
                <pre role="region" aria-label="Вывод команды" tabIndex={0}>
                  {[commandRunner.result.stdout, commandRunner.result.stderr].filter(Boolean).join("\n") || "Команда завершилась без вывода."}
                </pre>
              </div>
            )}
          </section>
        </DialogBackdrop>
      )}

      {filePanel.open && renderLayer(
        <DialogBackdrop label="Файлы проекта" className="modal-backdrop panel-backdrop" dismiss={closeFilePanel}>
          <section className="profile-modal wide-panel file-panel">
            <div className="modal-head">
              <div>
                <h2>Файлы проекта</h2>
                <p>{filePanel.listing?.currentPath || selectedProfile?.projectPath || "Проект не выбран"}</p>
              </div>
              <button type="button" className="icon-button" onClick={closeFilePanel} aria-label="Закрыть файлы проекта">
                <X size={16} />
              </button>
            </div>
            {filePanel.error && <div className="folder-error">{filePanel.error}</div>}
            <div className="file-breadcrumbs">
              {pathBreadcrumbs(listedDirectory).map((crumb, index) => (
                <button
                  key={`${crumb.path}-${index}`}
                  type="button"
                  onClick={() => void loadProjectTree(crumb.path)}
                  disabled={filePanel.loading}
                >
                  {crumb.label}
                </button>
              ))}
            </div>
            <div className="file-browser-layout">
              <section className="file-tree-panel">
                <div className="file-tree-toolbar">
                  <button
                    type="button"
                    onClick={() => filePanel.listing?.parentPath && void loadProjectTree(filePanel.listing.parentPath)}
                    disabled={!filePanel.listing?.parentPath || filePanel.loading}
                    title="На уровень выше"
                  >
                    <ArrowLeft size={14} />
                  </button>
                  <button type="button" onClick={() => void loadProjectTree(".")} disabled={filePanel.loading}>
                    <Folder size={14} />
                    Корень
                  </button>
                  <button type="button" title="Обновить папку" aria-label="Обновить папку"
                    onClick={() => void loadProjectTree(listedDirectory)} disabled={filePanel.loading}>
                    <RefreshCw size={14} className={filePanel.loading ? "spin" : ""} />
                  </button>
                </div>
                <div className="file-search-mode">
                  <button
                    type="button"
                    className={filePanel.mode !== "content" ? "active" : ""}
                    aria-pressed={filePanel.mode !== "content"}
                    onClick={() => setFilePanel((current) => ({ ...current, mode: "files" }))}
                  >
                    Файлы
                  </button>
                  <button
                    type="button"
                    className={filePanel.mode === "content" ? "active" : ""}
                    aria-pressed={filePanel.mode === "content"}
                    onClick={() => setFilePanel((current) => ({ ...current, mode: "content" }))}
                  >
                    Содержимое
                  </button>
                </div>
                {filePanel.mode === "content" ? (
                  <form
                    className="file-search-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void searchFilePanelContent();
                    }}
                  >
                    <Search size={14} />
                    <input
                      ref={fileSearchInput}
                      value={filePanel.contentQuery || ""}
                      placeholder="Поиск по содержимому (как grep)"
                      onChange={(event) => editFileSearch("contents", event.target.value)}
                    />
                    {filePanel.contentQuery ? (
                      <button
                        type="button"
                        aria-label="Очистить поиск по содержимому" onClick={() => clearFileSearch("contents")}
                      >
                        <X size={13} />
                      </button>
                    ) : null}
                  </form>
                ) : (
                  <form
                    className="file-search-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void searchFilePanel();
                    }}
                  >
                    <Search size={14} />
                    <input
                      ref={fileSearchInput}
                      value={filePanel.search || ""}
                      placeholder="Поиск файлов"
                      onChange={(event) => editFileSearch("names", event.target.value)}
                    />
                    {filePanel.search ? (
                      <button type="button" aria-label="Очистить поиск файлов" onClick={() => clearFileSearch("names")}>
                        <X size={13} />
                      </button>
                    ) : null}
                  </form>
                )}
                <div className="file-tree-list">
                  {filePanel.mode === "content" ? (
                    filePanel.contentLoading ? (
                      <div className="panel-loading compact">
                        <Loader2 size={16} className="spin" />
                        Ищу совпадения
                      </div>
                    ) : filePanel.contentResults ? (
                      filePanel.contentResults.length ? (
                        (() => {
                          const groups: { path: string; matches: ContentSearchMatch[] }[] = [];
                          for (const match of filePanel.contentResults) {
                            const last = groups[groups.length - 1];
                            if (last && last.path === match.path) last.matches.push(match);
                            else groups.push({ path: match.path, matches: [match] });
                          }
                          const query = filePanel.contentQuery || "";
                          return groups.map((group, groupIndex) => (
                            <div key={`${group.path}-${groupIndex}`} className="content-match-group">
                              <div className="content-match-file" title={group.path}>
                                <FileText size={14} />
                                <span>{group.path}</span>
                                <small>{group.matches.length}</small>
                              </div>
                              {group.matches.map((match, index) => (
                                <button
                                  key={`${match.line}-${index}`}
                                  type="button"
                                  className={`content-match-row ${activeFileMatch?.match.path === match.path && activeFileMatch.activeLine === match.line ? "active" : ""}`}
                                  aria-current={activeFileMatch?.match.path === match.path && activeFileMatch.activeLine === match.line ? "location" : undefined}
                                  onClick={() => void openProjectFile(match.path, match)}
                                >
                                  <small>{match.line}</small>
                                  <span>{highlightQueryIn(match.text.trim(), query, `${groupIndex}-${index}`)}</span>
                                </button>
                              ))}
                            </div>
                          ));
                        })()
                      ) : (
                        <div className="folder-empty">Совпадений не найдено.</div>
                      )
                    ) : (
                      <div className="folder-empty">Введите строку для поиска по содержимому файлов.</div>
                    )
                  ) : filePanel.searchLoading ? (
                    <div className="panel-loading compact">
                      <Loader2 size={16} className="spin" />
                      Ищу файлы
                    </div>
                  ) : filePanel.searchResults ? (
                    filePanel.searchResults.length ? (
                      filePanel.searchResults.map((entry) => (
                        <button
                          key={entry.path}
                          type="button"
                          className={`file-tree-row file search-result ${filePanel.file?.path === entry.path ? "active" : ""}`}
                          title={entry.path}
                          aria-label={entry.path}
                          onClick={() => void openProjectFile(entry.path)}
                        >
                          <FileText size={15} />
                          <FileRowLabel value={entry.path} />
                        </button>
                      ))
                    ) : (
                      <div className="folder-empty">Ничего не найдено.</div>
                    )
                  ) : filePanel.loading && !filePanel.listing ? (
                    <div className="panel-loading compact">
                      <Loader2 size={16} className="spin" />
                      Загружаю файлы
                    </div>
                  ) : filePanel.listing?.entries.length ? (
                    filePanel.listing.entries.map((entry) => {
                      const detail = entry.kind === "directory"
                        ? [entry.isGit && "git", entry.hasPackageJson && "app"].filter(Boolean).join(" · ")
                        : formatBytes(entry.size);
                      return (
                        <button
                          key={entry.path}
                          type="button"
                          className={`file-tree-row ${entry.kind} ${filePanel.file?.path === entry.path ? "active" : ""}`}
                          title={entry.path}
                          aria-label={entry.name}
                          aria-description={detail || undefined}
                          onClick={() =>
                            entry.kind === "directory"
                              ? void loadProjectTree(entry.path)
                              : void openProjectFile(entry.path)
                          }
                        >
                          {entry.kind === "directory" ? <Folder size={15} /> : <FileText size={15} />}
                          <FileRowLabel value={entry.name} />
                          <small>{detail}</small>
                        </button>
                      );
                    })
                  ) : (
                    <div className="folder-empty">В папке ничего нет.</div>
                  )}
                </div>
              </section>

              <section className={`file-preview-panel${previousFilePreview ? " previous-file-preview" : ""}`}>
                {filePanel.loading && filePanel.file ? (
                  <div className="panel-loading compact">
                    <Loader2 size={16} className="spin" />
                    Обновляю файл
                  </div>
                ) : filePanel.file ? (
                  <>
                    <div className="file-preview-head">
                      <div>
                        <strong title={filePanel.file.path}>{filePanel.file.path}</strong>
                        <span>{formatBytes(filePanel.file.size)}{filePanel.file.truncated ? " · показано только начало" : ""}</span>
                        {filePreviewBinaryReasonId && (
                          <p className="file-preview-reason" id={filePreviewBinaryReasonId}>
                            Бинарный файл. Предпросмотр недоступен.
                          </p>
                        )}
                      </div>
                      <div>
                        <button
                          type="button"
                          className="secondary-button file-attach-button"
                          aria-disabled={filePreviewAlreadyAttached || undefined}
                          disabled={!filePreviewAlreadyAttached && attachments.length >= maxComposerAttachments}
                          onClick={() => {
                            const file = filePanel.file;
                            if (!file || filePreviewAlreadyAttached) return;
                            addMentionAttachment({ path: file.path, label: basenameOf(file.path) });
                          }}
                        >
                          {filePreviewAlreadyAttached ? <Check size={14} aria-hidden="true" /> : <Paperclip size={14} aria-hidden="true" />}
                          {filePreviewAlreadyAttached ? "Вложено"
                            : attachments.length >= maxComposerAttachments ? `Лимит: ${maxComposerAttachments} вложений` : "Вложить"}
                        </button>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => void openProjectDiff([{
                            key: filePanel.file!.path,
                            path: filePanel.file!.path,
                            label: basenameOf(filePanel.file!.path)
                          }])}
                        >
                          <FileText size={14} />
                          Diff
                        </button>
                        <FileCopyActions key={filePanel.file.path} file={filePanel.file} binaryReasonId={filePreviewBinaryReasonId} />
                      </div>
                    </div>
                    <span className="file-attach-status" role="status" aria-atomic="true">
                      {filePreviewAlreadyAttached ? "Файл уже в черновике." : ""}
                    </span>
                    {previousFilePreview && <p className="file-preview-history" role="status">Открыт из предыдущего поиска.</p>}
                    {filePanel.file.binary ? null : preview?.notice ? (
                      <div className="file-match-fallback">
                        <div role="status">
                          <strong>{preview.notice}</strong>
                          <p>{previousFileMatch ? "Совпадение из предыдущего поиска:" : "Совпадение из поиска:"}</p>
                          <code>{preview.match.text}</code>
                        </div>
                        <details key={preview.match.line + preview.match.path}>
                          <summary>{filePanel.file.truncated ? "Показать начало файла" : "Показать текущее содержимое"}</summary>
                          <pre className="file-preview-content">{filePanel.file.content || "Файл пустой."}</pre>
                        </details>
                      </div>
                    ) : preview ? (
                      <pre className="file-preview-content lined" ref={filePreviewRef}>
                        {preview.lines.map((lineText, index) => (
                          <div
                            key={index}
                            data-line={index + 1}
                            className={activeFileMatch?.activeLine === index + 1 ? "preview-line active" : "preview-line"}
                          >
                            <span className="preview-line-number">{index + 1}</span>
                            <span className="preview-line-text">{lineText || " "}</span>
                          </div>
                        ))}
                      </pre>
                    ) : (
                      <pre className="file-preview-content">{filePanel.file.content || "Файл пустой."}</pre>
                    )}
                  </>
                ) : (
                  <div className="file-empty-preview">
                    <FolderOpen size={24} />
                    <strong>Выберите файл</strong>
                    <span>Папки открываются внутри панели, файлы можно вложить в задачу или открыть diff.</span>
                  </div>
                )}
              </section>
            </div>
          </section>
        </DialogBackdrop>
      )}

      {mcpPanel.open && renderLayer(
        <DialogBackdrop label="MCP серверы" className="modal-backdrop panel-backdrop" dismiss={mcpPanel.close}>
          <section className="profile-modal command-runner-panel mcp-panel">
            <div className="modal-head">
              <div>
                <h2>MCP</h2>
                <p>{selectedProfile?.projectPath || "Проект не выбран"}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Закрыть список MCP-серверов" onClick={mcpPanel.close}>
                <X size={16} />
              </button>
            </div>
            <div className="panel-toolbar">
              <button type="button" className="secondary-button" aria-disabled={mcpPanel.loading || undefined}
                onClick={() => { if (!mcpPanel.loading) void refreshMcpPanel(); }}>
                {mcpPanel.loading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                Обновить
              </button>
              <button type="button" className="secondary-button" onClick={() => openProjectCommands(codexCommand("mcp add "))}>
                <Plus size={15} />
                Добавить
              </button>
              <button type="button" className="secondary-button" onClick={() => openProjectCommands(codexCommand("mcp --help"))}>
                <Terminal size={15} />
                Справка
              </button>
            </div>
            {mcpPanel.error && <div className="folder-error">{mcpPanel.error}</div>}
            {mcpRuntimeStatus.phase === "failed" && (
              <div className="folder-error" role="status">
                Не удалось проверить текущее состояние MCP. {mcpPanel.result?.servers.length ? "Показаны только настройки из Codex CLI. " : ""}
                Нажмите «Обновить», чтобы повторить проверку.
              </div>
            )}
            {mcpPanel.loading && !mcpPanel.result ? (
              <div className="panel-loading">
                <Loader2 size={18} className="spin" />
                Читаю MCP
              </div>
            ) : (
              <div className="mcp-list">
                {(() => {
                  const shellServers = mcpPanel.result?.servers ?? [];
                  const names = new Set<string>(shellServers.map((server) => server.name));
                  (mcpServerStatus?.data ?? []).forEach((entry) => names.add(entry.name));
                  if (names.size === 0) {
                    if (mcpRuntimeStatus.phase === "loading") return <div className="folder-empty" role="status">Читаю статус MCP…</div>;
                    if (mcpPanel.error) return null;
                    if (mcpRuntimeStatus.phase === "failed") return mcpPanel.result?.exitCode === 0
                      ? <div className="folder-empty">В списке Codex CLI нет MCP-серверов.</div>
                      : null;
                    return <div className="folder-empty">MCP серверы не настроены.</div>;
                  }
                  return Array.from(names).map((name) => {
                    const server = shellServers.find((item) => item.name === name);
                    const detail = mcpServerStatus?.data.find((entry) => entry.name === name);
                    return (
                      <div key={name} className="mcp-row">
                        <Server size={16} />
                        <div>
                          <strong>{name}</strong>
                          {detail ? (
                            <span>
                              {mcpAuthLabel(detail.authStatus)}
                              {" · "}
                              {Object.keys(detail.tools).length} инструментов
                              {detail.resources.length > 0 ? ` · ${detail.resources.length} ресурсов` : ""}
                              {detail.serverInfo?.version ? ` · v${detail.serverInfo.version}` : ""}
                            </span>
                          ) : (
                            <span>
                              {server?.status || server?.raw || "Без статуса"}
                              {mcpRuntimeStatus.phase === "loading" ? " · читаю статус…" : ""}
                            </span>
                          )}
                        </div>
                        <button type="button" aria-label={`Войти в ${name}`} onClick={() => openProjectCommands(codexCommand(`mcp login ${name}`))}>
                          Войти
                        </button>
                        <button type="button" aria-label={`Удалить ${name}`} onClick={() => openProjectCommands(codexCommand(`mcp remove ${name}`))}>
                          Удалить
                        </button>
                      </div>
                    );
                  });
                })()}
                {mcpPanel.result?.raw && (
                  <details className="raw-details">
                    <summary>Вывод команды</summary>
                    <pre>{mcpPanel.result.raw}</pre>
                  </details>
                )}
              </div>
            )}
          </section>
        </DialogBackdrop>
      )}

      {templatesPanel.open && renderLayer(
        <DialogBackdrop label="Шаблоны задач" className="modal-backdrop panel-backdrop" dismiss={() => setTemplatesPanel({ open: false })}>
          <section className="profile-modal command-runner-panel templates-panel">
            <div className="modal-head">
              <div>
                <h2>Шаблоны задач</h2>
                <p>{connection === "connected" ? "Шаблон добавится в конец черновика без отправки." : "Подключитесь к проекту, чтобы добавить шаблон в черновик."}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Закрыть шаблоны" onClick={() => setTemplatesPanel({ open: false })}>
                <X size={16} />
              </button>
            </div>
            <div className="template-grid">
              {taskTemplates.map((template) => (
                <button key={template.id} type="button" disabled={connection !== "connected"} onClick={() => applyTaskTemplate(template)}>
                  <span className="command-icon">{template.icon}</span>
                  <strong>{template.title}</strong>
                  <small>{previewText(template.prompt)}</small>
                </button>
              ))}
            </div>
          </section>
        </DialogBackdrop>
      )}

      {timelinePanel.open && renderLayer(
        <DialogBackdrop label="Ход работы" className="modal-backdrop panel-backdrop" dismiss={() => setTimelinePanel({ open: false })}>
          <section className="profile-modal command-runner-panel timeline-panel">
            <div className="modal-head">
              <div>
                <h2>Ход работы</h2>
                <p>{activeThreadTitle || selectedProfile?.projectPath}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Закрыть ход работы" onClick={() => setTimelinePanel({ open: false })}>
                <X size={16} />
              </button>
            </div>
            <div className="timeline-metrics">
              <div><span>сообщения</span><strong>{timelineUserCount}</strong></div>
              <div><span>действия</span><strong>{timelineStepCount}</strong></div>
              <div><span>команды</span><strong>{timelineCommandCount}</strong></div>
              <div><span>файлы</span><strong>{timelineFileCount}</strong></div>
              {preferences.showTaskTimer && <div><span>время</span><strong>{taskTime}</strong></div>}
              <div><span>токены</span><strong>{taskTokenLabel.replace("токены: ", "")}</strong></div>
            </div>
            {(isBusy || finishedRun) && (
              <div className={`task-status inline ${isBusy ? "working" : "done"}`}>
                <TaskStatusHeading activity={taskStatusLabel} outcome={finishedRun?.status} />
              </div>
            )}
            <div className="timeline-list">
              {turnDisplay.slice(-8).map((turn) => (
                <article key={turn.id} className="timeline-item">
                  <MessageSquare size={15} />
                  <div>
                    <strong>{turn.user ? previewText(turn.user.text) : "Ответ Codex"}</strong>
                    <span>{turn.items.length} действий · {turn.files.length} файлов</span>
                  </div>
                </article>
              ))}
              {!turnDisplay.length && <p className="folder-empty">В этом чате пока нет действий.</p>}
            </div>
          </section>
        </DialogBackdrop>
      )}

      {isTerminalOpen && renderLayer(
        <div className="terminal-layer" role="presentation">
          <aside ref={terminalDrawerRef} className="terminal-drawer" aria-label="Терминал">
            <div className="terminal-head">
              <div>
                <strong>Терминал</strong>
                <span>
                  {selectedProfile?.projectPath || "Проект не выбран"}
                  {terminalSession ? (terminalRunning ? " · активна" : " · остановлена") : ""}
                </span>
              </div>
              <div className="terminal-head-actions">
                {terminalRunning && (
                  <button type="button" className="icon-button" onClick={stopTerminalSession} title="Прервать (Ctrl+C)">
                    <Square size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className={terminalRunning ? "icon-button" : "secondary-button"}
                  disabled={!terminalRunning && connection !== "connected"}
                  title={terminalSessionAction}
                  aria-label={terminalSessionAction}
                  onKeyDown={(event) => { if (event.key === "Enter" && event.repeat) event.preventDefault(); }}
                  onClick={(event) => {
                    // This control stays focused when its action changes. Do
                    // not activate the opposite action on a second click.
                    if (event.detail > 1) return;
                    if (terminalRunning) closeTerminalSessionClient();
                    else openTerminalDrawer();
                  }}
                >
                  {terminalRunning ? <Power size={15} aria-hidden="true" /> : <>
                    <RefreshCw size={15} aria-hidden="true" /> Новая сессия
                  </>}
                </button>
                <button type="button" className="icon-button" aria-label="Скрыть терминал" onClick={hideTerminalDrawer}>
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="quick-command-list">
              {quickCommands.map((command) => (
                <button
                  key={command}
                  type="button"
                  disabled={!terminalRunning}
                  onClick={() => sendTerminalCommand(command)}
                >
                  <Terminal size={14} />
                  {command}
                </button>
              ))}
            </div>
            {terminalSession?.error && <div className="folder-error">{terminalSession.error}</div>}
            <TerminalOutput
              key={terminalSession?.id ?? "inactive"}
              sessionId={terminalSession?.id}
              discarded={terminalSession?.discarded ?? 0}
              position={terminalPosition}
              text={terminalSession?.output || (terminalRunning ? "Здесь появится вывод команд." : connection === "connected" ?
                "Нет активной сессии." : "Сначала подключитесь к проекту.")}
            />
            <form
              className="terminal-command-row"
              onSubmit={(event) => {
                event.preventDefault();
                sendTerminalCommand(terminalLine.text, true);
              }}
            >
              <input
                value={terminalLine.text}
                onChange={event => terminalLine.edit(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    terminalLine.navigate(-1);
                  } else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    terminalLine.navigate(1);
                  }
                }}
                placeholder={terminalRunning ? "Команда и Enter · ↑ история" : "Нет активной сессии"}
                autoComplete="off"
                disabled={!terminalRunning}
              />
              <button
                type="submit"
                className="primary-button"
                disabled={!terminalRunning || !terminalLine.text.trim()}
              >
                <Terminal size={15} />
                Отправить
              </button>
            </form>
          </aside>
        </div>
      )}

      {isJournalOpen && renderLayer(
        <DialogBackdrop label="Журнал" className="modal-backdrop panel-backdrop" dismiss={() => setJournalOpen(false)}>
          <section className="profile-modal journal-panel">
            <div className="modal-head">
              <div>
                <h2>Журнал событий</h2>
                <p>Тихая диагностика приложения</p>
              </div>
              <div className="modal-head-actions">
                <ReportCopyButton className="secondary-button" copy={() => copyErrorReport()} />
                <button type="button" className="icon-button" aria-label="Закрыть журнал событий" onClick={() => setJournalOpen(false)}>
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="journal-list" tabIndex={logs.length > 0 ? 0 : undefined} role="region" aria-label="Записи журнала">
              {logs.length > 0 ? logs.map(entry => (
                <code key={entry.id}>{entry.text}</code>
              )) : (
                <span>Событий пока нет.</span>
              )}
            </div>
          </section>
        </DialogBackdrop>
      )}

      {isCommandOpen && renderLayer(
        <div
          className="modal-backdrop command-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCommand();
          }}
        >
          <div
            ref={commandDialogRef}
            className="command-modal"
            role="dialog"
            aria-label="Команды"
            aria-modal="true"
            tabIndex={-1}
            onKeyDown={event => {
              if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeCommand(); }
              if ((event.key === "ArrowUp" || event.key === "ArrowDown") &&
                  focusByArrow(event.currentTarget, ".command-item", event.key)) event.preventDefault();
            }}
          >
            <div className="command-search">
              <Command size={16} />
              <input
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                    // The IME owns candidate navigation, confirmation and cancellation.
                    event.stopPropagation();
                    return;
                  }
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const action = filteredCommandActions.find((item) => !item.disabled);
                    if (action) runCommandAction(action);
                  }
                }}
                placeholder="Что сделать?"
              />
              <button type="button" onClick={closeCommand} aria-label="Закрыть">
                <X size={15} />
              </button>
            </div>
            <div className="command-list">
              {filteredCommandActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className="command-item"
                  onClick={() => runCommandAction(action)}
                  disabled={action.disabled}
                >
                  <span className="command-icon">{action.icon}</span>
                  <span>
                    <strong>{action.label}</strong>
                    <small>{action.detail}</small>
                  </span>
                </button>
              ))}
              {filteredCommandActions.length === 0 && (
                <div className="command-empty">Нет действий</div>
              )}
            </div>
          </div>
        </div>
      )}

      {threadMenu && renderLayer(
        <ContextMenu anchor={threadMenu} label="Действия с чатом" dismiss={() => setThreadMenu(null)}>
          {Object.hasOwn(unassignedMetadata, threadMenu.thread.id) && !hasThreadMetadata(threadMetadata[threadMenu.thread.id]) && (
            <button type="button" role="menuitem" onClick={() => void assignLegacyMetadata(threadMenu.thread.id)}>
              <History size={15} />{unassignedMetadata[threadMenu.thread.id]?.hidden
                ? "Привязать прежние настройки и скрыть чат здесь" : "Привязать прежние настройки чата к этому проекту"}
            </button>
          )}
          {reorderEnabled && ([-1, 1] as const).map(delta => {
            const other = neighbor(threadMenu.thread, delta);
            return <button key={delta} type="button" role="menuitem" disabled={!other} onClick={() => {
              if (other) moveThread(threadMenu.thread.id, other.id, delta < 0 ? "before" : "after", true);
              setThreadMenu(null);
            }}>{delta < 0 ? <ArrowUp size={15} /> : <ArrowDown size={15} />}{delta < 0 ? "Переместить выше" : "Переместить ниже"}</button>;
          })}
          {reorderEnabled && manualOrder?.[threadMetadata[threadMenu.thread.id]?.pinned ? "pinned" : "recent"]?.length ? (
            <button type="button" role="menuitem" onClick={() => {
              void persistOrder({ section: threadMetadata[threadMenu.thread.id]?.pinned ? "pinned" : "recent", reset: true }, threadMenu.thread.id);
              setThreadMenu(null);
            }}><History size={15} />Вернуть порядок по дате</button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targetThread = threadMenu.thread;
              setThreadMenu(null);
              void togglePin(targetThread);
            }}
          >
            <Pin size={15} fill={threadMetadata[threadMenu.thread.id]?.pinned ? "currentColor" : "none"} />
            {threadMetadata[threadMenu.thread.id]?.pinned ? "Открепить" : "Закрепить"}
          </button>
          {threadMenu.thread.id === activeThread?.id && (
            <button type="button" role="menuitem" disabled={connection !== "connected" || !!loadingThreadId || olderPending || isBusy}
              onClick={() => { setThreadMenu(null); selectThread(threadMenu.thread, "refresh"); }}>
              <RefreshCw size={15} />Обновить историю
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={connection !== "connected" || forkNotice?.phase === "pending"}
            onClick={() => {
              const targetThread = threadMenu.thread;
              setThreadMenu(null);
              forkThread(targetThread);
            }}
          >
            <MessageSquare size={15} />
            Копия чата
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={connection !== "connected" || runtimeBusy || !!compaction.pending.current}
            onClick={() => {
              const targetThread = threadMenu.thread;
              setThreadMenu(null);
              compactThread(targetThread.id);
            }}
          >
            <History size={15} />
            Сжать
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              openRenameThread(threadMenu.thread, threadMenu.opener);
              setThreadMenu(null);
            }}
          >
            <Pencil size={15} />
            Переименовать
          </button>
          {showArchivedThreads ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetThread = threadMenu.thread;
                setThreadMenu(null);
                unarchiveThread(targetThread);
              }}
            >
              <Archive size={15} />
              Восстановить
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetThread = threadMenu.thread;
                setThreadMenu(null);
                send({ type: "archiveThread", threadId: targetThread.id });
              }}
            >
              <Archive size={15} />
              Архивировать
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="danger"
            disabled={connection !== "connected" || deletions.rows[threadMenu.thread.id]?.phase === "pending"}
            onClick={() => {
              askDeleteThread(threadMenu.thread);
              setThreadMenu(null);
            }}
          >
            <Trash2 size={15} />
            Удалить
          </button>
        </ContextMenu>
      )}

      {projectMenu && renderLayer(
        <ContextMenu anchor={projectMenu} label="Действия с проектом" dismiss={() => setProjectMenu(null)}>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targetProfile = projectMenu.profile;
              setProjectMenu(null);
              openProfile(targetProfile);
            }}
          >
            <Pencil size={15} />
            Изменить
          </button>
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              setDeletingProfile(projectMenu.profile);
              setProjectMenu(null);
            }}
          >
            <Trash2 size={15} />
            Удалить
          </button>
        </ContextMenu>
      )}

      {deletingProfile && renderLayer(
        <DeleteProfileDialog key={deletingProfile.id} id={deletingProfile.id} title={projectTitleOf(deletingProfile)}
          dismiss={() => setDeletingProfile(null)} removed={() => finishProfileRemoval(deletingProfile.id)} />
      )}

      {isProjectWorkbenchOpen && selectedProfile && renderLayer(
        <ProjectWorkbench
          open
          profileId={selectedProfile.id}
          password={sessionPasswords[selectedProfile.id] || undefined}
          passwordEndpoint={temporarySecrets[selectedProfile.id]?.endpoint}
          projectName={projectTitleOf(selectedProfile)}
          onClose={() => setProjectWorkbenchOpen(false)}
        />
      )}

      {renderLayer(
        <TaskCenter
          open={isTaskCenterOpen}
          tasks={workspaceState.tasks}
          availableProfileIds={availableProfileIds}
          onClose={() => setTaskCenterOpen(false)}
          onSelectTask={selectWorkspaceTask}
          onMarkRead={markWorkspaceTaskRead}
          onMarkAllRead={markAllWorkspaceTasksRead}
          getTaskContext={task => {
            const profile = profiles.find(item => item.id === task.profileId);
            return { chat: workspaceTaskChatName(task), project: profile ? projectTitleOf(profile) : undefined };
          }}
          getDraftContext={task => {
            const profile = profiles.find(item => item.id === task.profileId);
            return { project: profile ? projectTitleOf(profile) : task.path || "Исходный проект", text: workspaceDraft(task.profileId) };
          }}
        />
      )}

      {(isSettingsOpen || isSettingsClosing) && renderLayer(
        <div
          className={`settings-backdrop ${isSettingsClosing ? "closing" : ""}`}
          role="presentation"
          {...(isSettingsClosing ? { inert: "", "aria-hidden": true } : {})}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeSettings();
          }}
        >
          <aside ref={settingsDialogRef} className="settings-drawer" role="dialog" aria-modal={isSettingsOpen || undefined} aria-label="Настройки" tabIndex={-1}>
            <div className="modal-head">
              <div>
                <h2>Настройки</h2>
                <p>Поведение приложения и Codex</p>
                {preferenceAlert}
              </div>
              <button type="button" className="icon-button" onClick={closeSettings} title="Закрыть настройки" aria-label="Закрыть настройки">
                <X size={16} />
              </button>
            </div>

            <div className="settings-layout">
              <nav className="settings-nav" aria-label="Разделы настроек">
                {settingsTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={settingsTab === tab.id ? "active" : ""}
                    onClick={() => {
                      setSettingsTab(tab.id);
                      settingsBodyRef.current?.scrollTo({ top: 0 });
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </nav>
            <div ref={settingsBodyRef} className="settings-body">
              <section className="settings-section" hidden={settingsTab !== "codex"}>
              <h3>Codex</h3>
              <div className="cli-status-card">
                <div>
                  <span>Версия</span>
                  <strong>{cliVersionLabel}</strong>
                </div>
                <div>
                  <span>Новая версия</span>
                  <strong>{selectedCliStatus?.latest || "неизвестно"}</strong>
                </div>
                <button className="secondary-button" onClick={checkCodexCli} disabled={!selectedProfileId || isCliWorking}>
                  {cliPhase === "checking" ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                  Проверить
                </button>
                <button
                  className="primary-button"
                  onClick={runCodexAction}
                  disabled={!canRunCodexAction}
                >
                  {needsCodexCommand ? <Pencil size={15} /> : cliPhase === "updating" ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  {codexActionLabel}
                </button>
              </div>
              {selectedCliStatus?.message && (
                <div className="cli-install-note">
                  <Terminal size={14} />
                  <span>{selectedCliStatus.message}</span>
                </div>
              )}
              <label>
                Команда установки/обновления по умолчанию
                <input
                  value={preferences.defaultUpdateCommand}
                  onChange={(event) => void updatePreferences({ defaultUpdateCommand: event.target.value })}
                  autoComplete="off"
                />
              </label>
              <label className="toggle-row">
                <span>Проверять обновления при подключении</span>
                <input
                  type="checkbox"
                  checked={preferences.autoCheckUpdates}
                  onChange={(event) => void updatePreferences({ autoCheckUpdates: event.target.checked })}
                />
              </label>
            </section>

            <section className="settings-section" hidden={settingsTab !== "app"}>
              <h3>Приложение</h3>
              <div className="cli-status-card">
                <div>
                  <span>Установлено</span>
                  <strong>{appVersion}</strong>
                </div>
                <div>
                  <span>Последний релиз</span>
                  <strong>{appUpdate.result?.latest || "не проверено"}</strong>
                </div>
                <button className="secondary-button" onClick={() => void checkAppUpdate()} aria-disabled={appUpdate.loading}>
                  {appUpdate.loading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                  {appUpdate.loading ? "Проверяю…" : appUpdate.error ? "Повторить проверку" : "Проверить"}
                </button>
                <a
                  className="primary-button app-release-button"
                  href={appUpdate.result?.releaseUrl || `${repoUrl}/releases`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download size={15} />
                  {appUpdate.result?.releaseUrl ? "Открыть релиз" : "Все релизы"}
                </a>
              </div>
              {appUpdate.error && (
                <div className="cli-install-note">
                  <Terminal size={14} />
                  <span role="alert">{appUpdate.error}</span>
                </div>
              )}
              <label className="toggle-row">
                <span>Проверять релиз приложения автоматически</span>
                <input
                  type="checkbox"
                  checked={preferences.autoCheckAppUpdates}
                  onChange={(event) => void updatePreferences({ autoCheckAppUpdates: event.target.checked })}
                />
              </label>
              <label>
                Канал обновлений
                <select
                  value={preferences.appUpdateChannel}
                  onChange={(event) =>
                    void updatePreferences({
                      appUpdateChannel: event.target.value as AppPreferences["appUpdateChannel"]
                    })
                  }
                >
                  <option value="stable">stable</option>
                  <option value="preview">preview</option>
                </select>
              </label>
            </section>

            <section className="settings-section" hidden={settingsTab !== "server"}>
              <h3>Сервер</h3>
              <div className="monitor-grid">
                <div>
                  <span>Проект</span>
                  <strong>{selectedProfile ? projectTitleOf(selectedProfile) : "не выбран"}</strong>
                </div>
                <div>
                  <span>Подключение</span>
                  <strong>{statusText[connection]}</strong>
                </div>
                <div>
                  <span>App server</span>
                  <strong>{codexStatus || "нет статуса"}</strong>
                </div>
                <div>
                  <span>Чаты</span>
                  <strong>{visibleThreads.length}</strong>
                </div>
                <div>
                  <span>Codex CLI</span>
                  <strong>{cliVersionLabel}</strong>
                </div>
                <div>
                  <span>Приложение</span>
                  <strong>{appVersion}</strong>
                </div>
              </div>
              <div className="monitor-log">
                <Terminal size={14} />
                <span>{lastLogLine}</span>
              </div>
              {accountQuota && (accountQuota.primary || accountQuota.secondary) && (
                <div className="secret-card">
                  <div>
                    <Gauge size={15} aria-hidden="true" />
                    <span id="account-quota-heading">
                      Лимиты аккаунта{accountQuota.planType ? ` · план ${accountQuota.planType}` : ""}
                    </span>
                  </div>
                  <ul className="account-quota-windows" aria-labelledby="account-quota-heading">
                    {(["primary", "secondary"] as const).map(slot => {
                      const quota = accountQuota[slot];
                      if (!quota) return null;
                      const { windowDurationMins, resetsAt } = quota;
                      const period = typeof windowDurationMins === "number" && Number.isFinite(windowDurationMins) && windowDurationMins > 0
                        ? ` за ${formatRateLimitWindow(windowDurationMins)}` : "";
                      const hasReset = typeof resetsAt === "number" && resetsAt > 0 && Number.isFinite(new Date(resetsAt * 1000).getTime());
                      return <li key={slot}>
                        Использовано {quota.usedPercent}%{period}
                        {hasReset ? ` · сброс ${formatDate(resetsAt)}` : " · время сброса неизвестно"}
                      </li>;
                    })}
                  </ul>
                </div>
              )}
              <div className="secret-card">
                <div role="status">
                  <KeyRound size={15} aria-hidden="true" />
                  <span>{secretStatusLabel}</span>
                </div>
                <div>
                  <button type="button" className="secondary-button" aria-disabled={secretState.phase === "loading"}
                    onClick={() => void loadSecretStatus("manual")}>
                    <RefreshCw size={14} />
                    Статус
                  </button>
                  {sessionPasswords[selectedProfileId] && <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void saveCurrentSecret()}
                    disabled={!secretStatus?.available}
                  >
                    <KeyRound size={14} />
                    Повторить сохранение
                  </button>}
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => void deleteCurrentSecret()}
                    disabled={!hasStoredSecret}
                  >
                    Удалить
                  </button>
                </div>
              </div>
              <div className="profile-transfer-card">
                <div>
                  <Upload size={15} />
                  <span>Перенос проектов</span>
                  <small>Пароли и токены не экспортируются.</small>
                </div>
                {profileTransfer.notice && <p role={profileTransfer.notice.kind}
                  className={profileTransfer.notice.kind === "alert" ? "profile-save-error" : "transfer-status"}>
                  {profileTransfer.notice.text}
                </p>}
                <div ref={profileTransferActionsRef}>
                  <button type="button" className="secondary-button" aria-disabled={profileTransfer.busy || undefined}
                    onClick={() => { if (!profileTransfer.busy) void profileTransfer.exportFile(); }}>
                    <Download size={14} />
                    Экспорт
                  </button>
                  <button type="button" className="secondary-button" aria-disabled={profileTransfer.busy || undefined}
                    onClick={() => { if (!profileTransfer.busy) profileImportRef.current?.click(); }}>
                    <Upload size={14} />
                    Импорт
                  </button>
                  <input
                    ref={profileImportRef}
                    type="file"
                    disabled={profileTransfer.busy}
                    accept="application/json,.json"
                    className="hidden-file-input"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void profileTransfer.importFile(file);
                    }}
                  />
                </div>
              </div>
            </section>

            <section className="settings-section about-section" hidden={settingsTab !== "about"}>
              <div className="about-title">
                <FileText size={16} />
                <h3>О приложении</h3>
              </div>
              <p>
                Codex Remote — настольное приложение для работы с Codex CLI на удаленных серверах без ручного
                входа по SSH, перехода в папку проекта и запуска терминального `codex --yolo`.
              </p>
              <div className="about-grid">
                <div>
                  <span>Версия</span>
                  <strong>{appVersion}</strong>
                </div>
                <div>
                  <span>Платформы</span>
                  <strong>macOS, Windows, Linux</strong>
                </div>
                <div>
                  <span>Формат</span>
                  <strong>Electron + app-server</strong>
                </div>
                <div>
                  <span>Автор</span>
                  <strong>rub1kub</strong>
                </div>
              </div>
              <div className="about-links">
                <a href={releaseUrl} target="_blank" rel="noreferrer">Релиз {appVersion}</a>
                <a href={repoUrl} target="_blank" rel="noreferrer">GitHub</a>
              </div>
            </section>

            <section className="settings-section" hidden={settingsTab !== "appearance"}>
              <h3>Внешний вид</h3>
              <div className="segmented-control">
                <button className={preferences.theme === "light" ? "selected" : ""} onClick={() => void updatePreferences({ theme: "light" })}>
                  <Sun size={15} />
                  Светлая
                </button>
                <button className={preferences.theme === "dark" ? "selected" : ""} onClick={() => void updatePreferences({ theme: "dark" })}>
                  <Moon size={15} />
                  Темная
                </button>
                <button className={preferences.theme === "system" ? "selected" : ""} onClick={() => void updatePreferences({ theme: "system" })}>
                  <Monitor size={15} />
                  Система
                </button>
              </div>
              <div className="theme-color-grid" aria-label="Цвета интерфейса">
                <label className="theme-color-field">
                  <span>Акцент</span>
                  <input
                    type="color"
                    value={accentPickerValue}
                    onChange={(event) => void updatePreferences({ accentColor: event.target.value })}
                    title="Цвет активных элементов; яркость зависит от темы"
                  />
                </label>
                <label className="theme-color-field">
                  <span>Подключение</span>
                  <input
                    type="color"
                    value={connectionPickerValue}
                    onChange={(event) => void updatePreferences({ connectionColor: event.target.value })}
                    title="Цвет подключения"
                  />
                </label>
                <label className="theme-color-field">
                  <span>Мои сообщения</span>
                  <input
                    type="color"
                    value={userMessagePickerValue}
                    onChange={(event) => void updatePreferences({ userMessageColor: event.target.value })}
                    title="Цвет пользовательских сообщений"
                  />
                </label>
              </div>
              <button
                type="button"
                className="secondary-button theme-reset-button"
                onClick={() => void updatePreferences({ accentColor: "", connectionColor: "", userMessageColor: "" })}
                disabled={!preferences.accentColor && !preferences.connectionColor && !preferences.userMessageColor}
              >
                Сбросить цвета
              </button>
              <label className="toggle-row">
                <span>Анимации и живые индикаторы</span>
                <input
                  type="checkbox"
                  checked={preferences.animations}
                  onChange={(event) => void updatePreferences({ animations: event.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>Компактный режим</span>
                <input
                  type="checkbox"
                  checked={preferences.compactMode}
                  onChange={(event) => void updatePreferences({ compactMode: event.target.checked })}
                />
              </label>
            </section>

            <section className="settings-section" hidden={settingsTab !== "behavior"}>
              <h3>Поведение</h3>
              <label className="toggle-row">
                <span>Enter отправляет сообщение</span>
                <input
                  ref={enterToSendToggleRef}
                  type="checkbox"
                  checked={preferences.enterToSend}
                  aria-describedby={enterToSendRecovery ? "settings-enter-recovery" : undefined}
                  onChange={(event) => void updatePreferences({ enterToSend: event.target.checked })}
                />
              </label>
              {enterToSendRecovery && <div className="settings-enter-recovery">
                <small id="settings-enter-recovery" role="status">{enterToSendRecovery === "saving"
                  ? "Сохраняю отключение Enter…"
                  : "Отключение пока действует только в этом окне."}</small>
                <button type="button" className="secondary-button" disabled={enterToSendRecovery === "saving"} onClick={(event) => {
                  if (document.activeElement === event.currentTarget) enterToSendToggleRef.current?.focus();
                  void updatePreferences({ enterToSend: false });
                }}>Сохранить отключение</button>
              </div>}
              <label className="toggle-row">
                <span>Обновлять историю после ответа</span>
                <input
                  type="checkbox"
                  checked={preferences.autoRefreshHistory}
                  onChange={(event) => void updatePreferences({ autoRefreshHistory: event.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>Уведомлять о завершении</span>
                <input
                  type="checkbox"
                  checked={preferences.notifyOnCompletion}
                  onChange={(event) => void updatePreferences({ notifyOnCompletion: event.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>Показывать время задачи</span>
                <input
                  type="checkbox"
                  checked={preferences.showTaskTimer}
                  onChange={(event) => void updatePreferences({ showTaskTimer: event.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>Показывать токены задачи</span>
                <input
                  type="checkbox"
                  checked={preferences.showTokenUsage}
                  onChange={(event) => void updatePreferences({ showTokenUsage: event.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>Показывать журнал</span>
                <input
                  type="checkbox"
                  checked={preferences.showDiagnostics}
                  onChange={(event) => void updatePreferences({ showDiagnostics: event.target.checked })}
                />
              </label>
              <HistoryLimitField
                value={preferences.historyLimit}
                onSave={historyLimit => void updatePreferences({ historyLimit })}
              />
              </section>
            </div>
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
