#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { chromium } from "playwright";
import { testChat } from "./test-chat.mjs";
import { testProjectCommandOutput } from "./test-project-panels.mjs";
import { testChatCopy } from "./test-chat-copy.mjs";
import { testNestedMessageLists } from "./test-nested-message-lists.mjs";
import { testAccentContrast, testControlStates } from "./test-control-states.mjs";
import { testReducedTransparency } from "./test-reduced-transparency.mjs";
import { testThreadDragScroll, testThreadOrder } from "./test-thread-order.mjs";
import { testThreadCalendar } from "./test-thread-calendar.mjs";
import { testThreadSelection } from "./test-thread-selection.mjs";
import { testProjectChatRestore } from "./test-project-chat-restore.mjs";
import { testThreadTitles } from "./test-thread-titles.mjs";
import { testThreadPins } from "./test-thread-pins.mjs";
import { testThreadMetadataScope } from "./test-thread-metadata-scope.mjs";
import { testThreadDeletion } from "./test-thread-deletion.mjs";
import { testThreadHiding } from "./test-thread-hiding.mjs";
import { testAttachmentDelivery } from "./test-attachment-delivery.mjs";
import { testAttachmentTray } from "./test-attachment-tray.mjs";
import { testDraftWhitespace } from "./test-draft-whitespace.mjs";
import { testDraftSelection } from "./test-draft-selection.mjs";
import { testTemplateLayout, testTemplateUndo } from "./test-template-undo.mjs";
import { testPaletteComposition, testUserJourney } from "./test-user-journey.mjs";
import { testLocalizedShortcuts } from "./test-localized-shortcuts.mjs";
import { testEnterPreferenceFailure, testHistoryLimit, testPreferenceSaves } from "./test-preference-saves.mjs";
import { testHistoryLimitRefresh } from "./test-history-limit-refresh.mjs";
import { testModelCatalogFocus, testModelMenuZoom, testModelSelection } from "./test-model-selection.mjs";
import { testQuickCommands } from "./test-quick-commands.mjs";
import { testProfileRemoval } from "./test-profile-removal.mjs";
import { testProfileModeValidation, testProfileSave } from "./test-profile-save.mjs";
import { testProfileLiveTarget } from "./test-profile-live-target.mjs";
import { testProfileTransfer } from "./test-profile-transfer.mjs";
import { testFileMentionPopup, testFileMentions } from "./test-file-mentions.mjs";
import { testJournalReport, testJournalScroll } from "./test-journal-report.mjs";
import { testSidebarMotion, testSidebarWidth } from "./test-sidebar-width.mjs";
import { testInspectorLayout, testNarrowChatLayout } from "./test-narrow-chat-layout.mjs";
import { testInspectorMetrics } from "./test-inspector-metrics.mjs";
import { testComposerSizing } from "./test-composer-sizing.mjs";
import { testChatTailLayout } from "./test-chat-tail-layout.mjs";
import { testMcpRuntimeStatus } from "./test-mcp-runtime-status.mjs";
import { testAccountRateLimitUpdates, testAccountRateLimits } from "./test-account-rate-limits.mjs";
import { testProfileSecretHint, testSecretStatus } from "./test-secret-status.mjs";
import { testTransportRecovery } from "./test-transport-recovery.mjs";
import { testConnectCancellation } from "./test-connect-cancellation.mjs";
import { testApprovalInput } from "./test-approval-input.mjs";
import { testMcpElicitation } from "./test-mcp-elicitation.mjs";
import { testTerminalInput, testTerminalSessionClose, testTerminalViewport } from "./test-terminal-input.mjs";
import { testNewChatAfterDisconnect, testNewChatDraft } from "./test-new-chat-draft.mjs";
import { testSkillMentions } from "./test-skill-mentions.mjs";
import { testInstructionHeading, testInstructionSave, testInstructionTabResume } from "./test-instruction-save.mjs";
import { testMatchForcedColors, testMatchPreview, testMatchQueryOwnership } from "./test-match-preview.mjs";
import { testChatRunMetrics } from "./test-chat-run-metrics.mjs";
import { testChatSteps } from "./test-chat-steps.mjs";
import { testChatCompaction } from "./test-chat-compaction.mjs";
import { testChatSearch } from "./test-chat-search.mjs";
import { testDiffCopy, testDiffKeyboard } from "./test-diff-copy.mjs";
import { testChangedFileSelection } from "./test-changed-file-selection.mjs";
import { testCliCommandPath } from "./test-cli-command-path.mjs";
import { testCliCommandRecovery, testCliDiagnostics } from "./test-cli-diagnostics.mjs";
import { testArchivedTaskChat } from "./test-archived-task-chat.mjs";
import { testSettingsExit } from "./test-settings-exit.mjs";
import { testApprovalSource } from "./test-approval-source.mjs";
import { testTaskCenterFocus, testTaskCenterZoom } from "./test-task-center-focus.mjs";
import { testTaskCardContext } from "./test-task-card-context.mjs";
import { testSlashSuggestions } from "./test-slash-suggestions.mjs";
import { testGitRename } from "./test-git-rename.mjs";
import { testGitFirstCommit } from "./test-git-first-commit.mjs";
import { testGitBranchesZoom } from "./test-git-branches-zoom.mjs";
import { testGitConflicts } from "./test-git-conflicts.mjs";
import { testRuntimeLogs, testRuntimeProcesses } from "./test-runtime-processes.mjs";
import { testThreadMenuZoom } from "./test-thread-menu-zoom.mjs";
import { testHistoryPageFocus } from "./test-history-page-focus.mjs";
import { testFileCopy } from "./test-file-copy.mjs";
import { testProjectFileAttachments } from "./test-project-file-attachments.mjs";
import { testFileNavigation, testFilePreviewZoom, testFileSearchFocus, testLongFileNames } from "./test-file-navigation.mjs";
import { testAppUpdates } from "./test-app-updates.mjs";
import { testProjectDestinations } from "./test-project-destinations.mjs";
import { testProjectDirectoryFocus } from "./test-project-directory-focus.mjs";
import { testChatFork } from "./test-chat-fork.mjs";
import { testTurnSteering } from "./test-turn-steering.mjs";
import { testReviewLifecycle } from "./test-review-lifecycle.mjs";
import { testInterruptRecovery } from "./test-interrupt-recovery.mjs";

const focusedChecks = {
  "control-states": (page, base) => testControlStates(page, base, capture),
  "accent-contrast": (page, base) => testAccentContrast(page, base, capture),
  "chat-follow": (page, base) => testChat(page, base, capture, { stopAfterFollow: true }),
  "command-output": (page, base) => testProjectCommandOutput(page, base, capture),
  "chat-copy": (page, base) => testChatCopy(page, base, capture),
  "nested-message-lists": (page, base) => testNestedMessageLists(page, base, capture),
  "thread-drag-scroll": (page, base) => testThreadDragScroll(page, base, capture),
  "thread-menu-zoom": testThreadMenuZoom,
  "history-page-focus": testHistoryPageFocus,
  "history-limit-refresh": testHistoryLimitRefresh,
  "git-first-commit": (page, base) => testGitFirstCommit(page, base, dataDir),
  "git-branches-zoom": (page, base) => testGitBranchesZoom(page, base, dataDir, capture),
  "git-conflicts": (page, base) => testGitConflicts(page, base, dataDir),
  "runtime-processes": (page, base) => testRuntimeProcesses(page, base, capture),
  "runtime-logs": (page, base) => testRuntimeLogs(page, base, capture),
  "mcp-runtime-status": (page, base) => testMcpRuntimeStatus(page, base, capture),
  "mcp-elicitation": (page, base) => testMcpElicitation(page, base, dataDir, capture),
  "account-rate-limits": (page, base) => testAccountRateLimits(page, base, capture),
  "account-rate-limit-updates": (page, base) => testAccountRateLimitUpdates(page, base, dataDir, capture),
  "secret-status": (page, base) => testSecretStatus(page, base, capture),
  "profile-secret-hint": (page, base) => testProfileSecretHint(page, base, capture),
  "profile-mode-validation": (page, base) => testProfileModeValidation(page, base, dataDir, capture),
  "profile-live-target": (page, base) => testProfileLiveTarget(page, base, dataDir, capture),
  "narrow-chat-layout": testNarrowChatLayout,
  "inspector-layout": (page, base) => testInspectorLayout(page, base, capture),
  "inspector-metrics": (page, base) => testInspectorMetrics(page, base, capture),
  "composer-sizing": (page, base) => testComposerSizing(page, base, capture),
  "chat-tail-layout": (page, base) => testChatTailLayout(page, base, capture),
  "reduced-transparency": (page, base) => testReducedTransparency(page, base, capture),
  "thread-metadata-scope": testThreadMetadataScope,
  "thread-calendar": testThreadCalendar,
  "thread-selection": (page, base) => testThreadSelection(page, base, capture),
  "project-chat-restore": testProjectChatRestore,
  "file-navigation": (page, base) => testFileNavigation(page, base, dataDir),
  "file-preview-zoom": (page, base) => testFilePreviewZoom(page, base, dataDir, capture),
  "file-search-focus": (page, base) => testFileSearchFocus(page, base, dataDir),
  "file-long-names": (page, base) => testLongFileNames(page, base, dataDir),
  "project-file-attachments": (page, base) => testProjectFileAttachments(page, base, dataDir, capture),
  "thread-titles": testThreadTitles,
  "draft-whitespace": testDraftWhitespace,
  "draft-selection": (page, base) => testDraftSelection(page, base, capture),
  "template-undo": testTemplateUndo,
  "template-layout": (page, base) => testTemplateLayout(page, base, capture),
  "approval-source": (page, base) => testApprovalSource(page, base, capture),
  "task-center-focus": (page, base) => testTaskCenterFocus(page, base, capture),
  "task-center-zoom": (page, base) => testTaskCenterZoom(page, base, capture),
  "task-card-context": (page, base) => testTaskCardContext(page, base, capture),
  "slash-suggestions": testSlashSuggestions,
  "settings-exit": testSettingsExit,
  "preference-saves": testPreferenceSaves,
  "enter-preference-failure": (page, base) => testEnterPreferenceFailure(page, base, capture),
  "archived-task-chat": (page, base) => testArchivedTaskChat(page, base, capture),
  "cli-command-path": (page, base) => testCliCommandPath(page, base, dataDir),
  "cli-diagnostics": (page, base) => testCliDiagnostics(page, base, dataDir),
  "cli-command-recovery": (page, base) => testCliCommandRecovery(page, base, dataDir, capture),
  "changed-file-selection": (page, base) => testChangedFileSelection(page, base, dataDir, capture),
  "thread-hiding": testThreadHiding,
  "quick-commands": testQuickCommands,
  "model-selection": testModelSelection,
  "model-catalog-focus": testModelCatalogFocus,
  "model-menu-zoom": (page, base) => testModelMenuZoom(page, base, capture),
  "profile-transfer": (page, base) => testProfileTransfer(page, base, capture),
  "journal-report": (page, base) => testJournalReport(page, base, capture), "journal-scroll": testJournalScroll,
  "file-mentions": testFileMentions, "sidebar-width": testSidebarWidth,
  "file-mention-popup": (page, base) => testFileMentionPopup(page, base, capture),
  "sidebar-motion": testSidebarMotion,
  "transport-recovery": testTransportRecovery, "approval-input": testApprovalInput,
  "connect-cancellation": (page, base) => testConnectCancellation(page, base, dataDir, capture),
  "terminal-input": (page, base) => testTerminalInput(page, base, capture),
  "terminal-session-close": (page, base) => testTerminalSessionClose(page, base, capture),
  "terminal-viewport": (page, base) => testTerminalViewport(page, base, capture),
  "thread-order": testThreadOrder, "thread-pins": testThreadPins,
  "thread-deletion": (page, base) => testThreadDeletion(page, base, capture),
  "attachment-delivery": (page, base) => testAttachmentDelivery(page, base, dataDir),
  "attachment-tray": (page, base) => testAttachmentTray(page, base, capture),
  "new-chat-draft": testNewChatDraft, "skill-mentions": testSkillMentions,
  "new-chat-after-disconnect": (page, base) => testNewChatAfterDisconnect(page, base, dataDir, capture),
  "instruction-save": (page, base) => testInstructionSave(page, base, dataDir),
  "instruction-tab-resume": (page, base) => testInstructionTabResume(page, base, dataDir, capture),
  "instruction-heading": (page, base) => testInstructionHeading(page, base, capture),
  "match-preview": (page, base) => testMatchPreview(page, base, dataDir, capture),
  "match-query-ownership": (page, base) => testMatchQueryOwnership(page, base, dataDir, capture),
  "match-forced-colors": (page, base) => testMatchForcedColors(page, base, dataDir, capture),
  "chat-run-metrics": testChatRunMetrics, "chat-compaction": testChatCompaction, "profile-save": testProfileSave, "chat-search": testChatSearch,
  "chat-steps": (page, base) => testChatSteps(page, base, capture),
  "diff-copy": (page, base) => testDiffCopy(page, base, dataDir),
  "diff-keyboard": (page, base) => testDiffKeyboard(page, base, dataDir, capture),
  "git-rename": (page, base) => testGitRename(page, base, dataDir),
  "file-copy": (page, base) => testFileCopy(page, base, dataDir), "app-updates": testAppUpdates,
  "project-destinations": (page, base) => testProjectDestinations(page, base, capture), "chat-fork": testChatFork, "turn-steering": testTurnSteering,
  "project-directory-focus": testProjectDirectoryFocus,
  "review-lifecycle": testReviewLifecycle, "history-limit": testHistoryLimit, "palette-ime": testPaletteComposition,
  "interrupt-recovery": (page, base) => testInterruptRecovery(page, base, dataDir, capture),
  "localized-shortcuts": testLocalizedShortcuts
};
const only = process.argv.find(arg => arg.startsWith("--only="))?.slice(7);
const selectedChecks = only?.split(",");
for (const check of selectedChecks ?? []) if (!Object.hasOwn(focusedChecks, check)) throw new Error("Unknown UI check: " + check);

const port = Number(process.env.CODEX_REMOTE_UI_TEST_PORT || 5199);
const baseUrl = `http://127.0.0.1:${port}`;
const dataDir = await mkdtemp(path.join(os.tmpdir(), "codex-remote-ui-"));
const capture = process.argv.includes("--screenshots") ? async (locator, name) => {
  const dir = path.resolve("output/playwright");
  await mkdir(dir, { recursive: true });
  await locator.screenshot({ path: path.join(dir, name + ".png"), animations: "disabled" });
} : undefined;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("UI test server did not become healthy.");
}

const server = spawn(process.execPath, ["build/server/index.js"], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    CODEX_REMOTE_CONSOLE_HOME: dataDir
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let serverError = "";
server.stderr.on("data", (chunk) => {
  serverError += chunk.toString("utf8");
});

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
  if (selectedChecks) {
    for (const name of new Set(selectedChecks)) await runFocused(focusedChecks[name]);
  }
  else await runFull();
  console.log(only ? "ui e2e: " + only + ": ok" : "ui e2e: ok");
} catch (error) {
  if (serverError.trim()) console.error(serverError.trim());
  throw error;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await rm(dataDir, { recursive: true, force: true });
}

async function runFocused(check) {
  const viewport = check === testThreadOrder ? { width: 1100, height: 850 } : { width: 860, height: 620 };
  const page = await browser.newPage({ viewport });
  try { await check(page, baseUrl); }
  finally { await page.close(); }
}

async function runFull() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(baseUrl);

  assert(await page.locator(".chat-header .connection-chip").count() === 0, "header duplicates the project connection status");
  assert(await page.locator(".sidebar-footer").count() === 0, "legacy sidebar footer is still rendered");
  assert(await page.locator(".sidebar .sidebar-tasks-row").count() === 1, "tasks row is missing from the sidebar source list");
  assert(
    await page.locator('.chat-header .header-actions [title="Настройки"]').count() === 1,
    "settings button is missing from the toolbar"
  );

  await page.getByTitle("Команды").click();
  const commandModal = page.locator(".command-modal");
  await commandModal.waitFor({ state: "visible" });
  assert(
    await page.evaluate(() => document.activeElement?.classList.contains("command-modal")),
    "command dialog does not receive neutral initial focus"
  );
  assert(
    !(await page.getByPlaceholder("Что сделать?").evaluate((input) => input === document.activeElement)),
    "command input is focused immediately"
  );
  const commandBox = await commandModal.boundingBox();
  assert(commandBox, "command modal geometry is unavailable");
  await page.mouse.click(Math.max(8, commandBox.x - 24), 100);
  await commandModal.waitFor({ state: "detached", timeout: 1_000 });

  await page.getByTitle("Модель и режим ответа").click();
  await page.waitForTimeout(220);
  const composerPopover = page.locator(".composer-popover");
  const popoverBox = await composerPopover.boundingBox();
  assert(popoverBox, "model popover geometry is unavailable");
  assert(popoverBox.width <= 400, "model popover is wider than a compact desktop menu");
  assert(popoverBox.height < 600, "model popover covers too much of the workspace");
  assert(await page.locator(".modal-backdrop, .settings-backdrop").count() === 0, "model popover created an unexpected overlay");
  await page.locator(".popover-disclosure").filter({ hasText: "Модель" }).click();
  assert(await page.getByRole("button", { name: "GPT-5.6-Sol" }).isVisible(), "GPT-5.6-Sol is missing from the model picker");
  assert(await page.getByRole("button", { name: "GPT-5.6-Terra" }).isVisible(), "GPT-5.6-Terra is missing from the model picker");
  assert(await page.getByRole("button", { name: "GPT-5.6-Luna" }).isVisible(), "GPT-5.6-Luna is missing from the model picker");
  await page.keyboard.press("Escape");

  await page.getByTitle("Центр задач").click();
  const taskLayer = page.locator(".task-center-layer");
  const taskDrawer = page.locator(".task-center-drawer");
  await taskLayer.waitFor({ state: "visible" });
  const drawerBox = await taskDrawer.boundingBox();
  assert(drawerBox, "task center geometry is unavailable");
  assert(Math.abs(drawerBox.x - (1280 - drawerBox.width) / 2) <= 2, "task center is not centered");
  assert(drawerBox.height <= 764, "task center exceeds the viewport");
  await page.mouse.click(Math.max(8, drawerBox.x - 30), 120);
  await page.waitForFunction(
    () => document.querySelector(".task-center-layer")?.classList.contains("closing"),
    undefined,
    { timeout: 500 }
  );
  await taskLayer.waitFor({ state: "detached", timeout: 1_000 });

  await page.getByTitle("Настройки").click();
  const settingsLayer = page.locator(".settings-backdrop");
  await settingsLayer.waitFor({ state: "visible" });
  const settingsBody = page.locator(".settings-body");
  // Measure both boxes in the same animation frame during drawer entry.
  const gap = await settingsLayer.evaluate(el => el.querySelector(".settings-body").getBoundingClientRect().top -
    el.querySelector(".settings-drawer > .modal-head").getBoundingClientRect().bottom);
  assert(gap >= -1, "settings content overlaps the header");
  await settingsBody.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.mouse.click(20, 200);
  await settingsLayer.waitFor({ state: "detached", timeout: 1_200 });
  await page.getByTitle("Настройки").click();
  await settingsLayer.waitFor({ state: "visible" });
  assert(await settingsBody.evaluate((element) => element.scrollTop) === 0, "settings reopen at a stale scroll position");
  await page.getByRole("button", { name: "Темная" }).click();
  assert(await page.locator("html").evaluate((element) => element.classList.contains("theme-snap")), "theme switch is not atomic");
  assert(
    await page.locator(".settings-section").first().evaluate((element) => getComputedStyle(element).transitionDuration) === "0s",
    "theme switch leaves delayed element transitions active"
  );
  await page.getByTitle("Закрыть настройки").click();
  await settingsLayer.waitFor({ state: "detached", timeout: 1_200 });

  const composerBox = await page.locator(".composer-box").boundingBox();
  const textareaBox = await page.locator(".composer textarea").boundingBox();
  assert(composerBox && textareaBox, "composer geometry is unavailable");
  assert(textareaBox.y >= composerBox.y, "composer text starts above its container");
  assert(textareaBox.y + textareaBox.height <= composerBox.y + composerBox.height, "composer text overflows its container");
  const sidebarBox = await page.locator(".sidebar").boundingBox();
  assert(sidebarBox, "sidebar geometry is unavailable");
  assert(
    sidebarBox.y <= 1 && sidebarBox.height >= 798,
    `sidebar does not run the full window height (${sidebarBox.y} / ${sidebarBox.height})`
  );

  await page.locator(".project-list").evaluate((list) => {
    const createGroup = (server, project, state = "") => {
      const group = document.createElement("section");
      group.className = "project-group ui-project-group";
      group.innerHTML = `
        <div class="server-row"><span>${server}</span></div>
        <div class="project-row ${state}">
          <button class="project-open" type="button">
          <span class="project-icon">●</span>
          <span class="project-copy">
            <span class="project-name-line"><span class="project-name">${project}</span></span>
            <small class="project-path">/workspace/${project}</small>
          </span>
          </button>
          ${state.includes("connecting") ? '<span class="project-activity spin">◌</span>' : ""}
        </div>
      `;
      return group;
    };
    list.append(createGroup("first-server", "first-project", "active ui-project-fixture"));
    list.append(createGroup("second-server", "second-project", "active connecting ui-project-connecting-fixture"));
  });
  const projectListBox = await page.locator(".project-list").boundingBox();
  const projectGroups = page.locator(".ui-project-group");
  const firstProjectGroupBox = await projectGroups.nth(0).boundingBox();
  const secondProjectGroupBox = await projectGroups.nth(1).boundingBox();
  const firstProjectRowBox = await projectGroups.nth(0).locator(".project-row").boundingBox();
  assert(
    projectListBox && firstProjectGroupBox && secondProjectGroupBox && firstProjectRowBox,
    "project list geometry is unavailable"
  );
  assert(
    secondProjectGroupBox.y >= firstProjectGroupBox.y + firstProjectGroupBox.height - 1,
    "server groups are laid out horizontally in the narrow sidebar"
  );
  assert(firstProjectRowBox.width >= projectListBox.width - 4, "project row does not fill the sidebar width");
  const activeProjectStyle = await page.locator(".ui-project-fixture").evaluate((element) => {
    const style = getComputedStyle(element);
    const probe = document.createElement("span");
    probe.style.background = "var(--surface-2)";
    probe.style.color = "var(--text-1)";
    element.append(probe);
    const probeStyle = getComputedStyle(probe);
    const result = {
      borderColor: style.borderColor,
      boxShadow: style.boxShadow,
      backgroundColor: style.backgroundColor,
      neutralBackground: probeStyle.backgroundColor,
      iconColor: getComputedStyle(element.querySelector(".project-icon")).color,
      neutralIconColor: probeStyle.color
    };
    probe.remove();
    return result;
  });
  assert(activeProjectStyle.borderColor === "rgba(0, 0, 0, 0)", "active project still has a colored border");
  assert(activeProjectStyle.boxShadow === "none", "active project still has an accent outline");
  assert(
    activeProjectStyle.backgroundColor === activeProjectStyle.neutralBackground,
    "active project uses an accent-tinted background"
  );
  assert(activeProjectStyle.iconColor === activeProjectStyle.neutralIconColor, "active project icon still implies connection");
  const connectingProjectStyle = await page.locator(".ui-project-connecting-fixture").evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--ai-accent)";
    element.append(probe);
    const result = {
      spinnerColor: getComputedStyle(element.querySelector(".project-activity")).color,
      accentColor: getComputedStyle(probe).color
    };
    probe.remove();
    return result;
  });
  assert(connectingProjectStyle.spinnerColor === connectingProjectStyle.accentColor, "connecting spinner is not blue");
  await projectGroups.evaluateAll((groups) => groups.forEach((group) => group.remove()));

  await page.locator(".thread-list").evaluate((list) => {
    const fixture = document.createElement("div");
    fixture.className = "thread-row active ui-thread-fixture";
    fixture.innerHTML = '<button class="thread-main"><span>Selected thread</span><small>now</small></button>';
    list.append(fixture);
  });
  const activeThreadStyle = await page.locator(".ui-thread-fixture").evaluate((element) => {
    const style = getComputedStyle(element);
    const probe = document.createElement("span");
    probe.style.background = "var(--surface-2)";
    element.append(probe);
    const result = {
      borderColor: style.borderColor,
      boxShadow: style.boxShadow,
      transform: style.transform,
      backgroundColor: style.backgroundColor,
      neutralBackground: getComputedStyle(probe).backgroundColor
    };
    probe.remove();
    return result;
  });
  assert(activeThreadStyle.borderColor === "rgba(0, 0, 0, 0)", "active thread still has a colored border");
  assert(activeThreadStyle.boxShadow === "none", "active thread still has a left accent edge");
  assert(activeThreadStyle.transform === "none", "active thread still shifts sideways");
  assert(
    activeThreadStyle.backgroundColor === activeThreadStyle.neutralBackground,
    "active thread uses an accent-tinted background"
  );
  await page.locator(".ui-thread-fixture").evaluate((element) => element.remove());

  await page.locator(".messages").evaluate((messages) => {
    const fixture = document.createElement("section");
    fixture.className = "turn-group ui-geometry-fixture";
    fixture.innerHTML = `
      <article class="message user">
        <div class="message-avatar">Вы</div>
        <div class="message-body">
          <div class="message-head"><span class="message-author">Вы</span></div>
          <div class="message-content">${"Длинное пользовательское сообщение ".repeat(24)}</div>
        </div>
      </article>
      <article class="message assistant">
        <div class="message-avatar">C</div>
        <div class="message-body">
          <div class="message-head"><span class="message-author">Codex</span></div>
          <div class="message-content">${"Развернутый итог задачи ".repeat(20)}</div>
        </div>
      </article>
    `;
    messages.append(fixture);
  });
  const fixtureMessages = page.locator(".ui-geometry-fixture > .message");
  const userMessageBox = await fixtureMessages.nth(0).boundingBox();
  const assistantMessageBox = await fixtureMessages.nth(1).boundingBox();
  const userBodyBox = await fixtureMessages.nth(0).locator(".message-body").boundingBox();
  const assistantBodyBox = await fixtureMessages.nth(1).locator(".message-body").boundingBox();
  assert(userMessageBox && assistantMessageBox && userBodyBox && assistantBodyBox, "message geometry is unavailable");
  assert(assistantMessageBox.y >= userMessageBox.y + userMessageBox.height, "messages in one turn are laid out horizontally");
  assert(userBodyBox.width >= userMessageBox.width * 0.6, "long user message collapsed into a narrow column");
  assert(assistantBodyBox.width >= assistantMessageBox.width * 0.8, "assistant message collapsed into a narrow column");
  await page.locator(".ui-geometry-fixture").evaluate((element) => element.remove());

  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  const darkBackground = await page.locator(".app-shell").evaluate((element) => getComputedStyle(element).backgroundColor);
  assert(darkBackground !== "rgb(255, 255, 255)", "system dark theme did not apply");

  await page.close();
  const controls = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await testControlStates(controls, baseUrl, capture);
  await controls.close();
  const conversation = await browser.newPage({ viewport: { width: 860, height: 620 } });
  await testChat(conversation, baseUrl, capture);
  await conversation.close();
  const journey = await browser.newPage({ viewport: { width: 860, height: 620 } });
  await testUserJourney(journey, baseUrl);
  await journey.close();
  const preferences = await browser.newPage({ viewport: { width: 860, height: 620 } });
  await testPreferenceSaves(preferences, baseUrl);
  await preferences.close();
  const removal = await browser.newPage({ viewport: { width: 860, height: 620 } });
  await testProfileRemoval(removal, baseUrl);
  await removal.close();
  for (const [name, check] of Object.entries(focusedChecks)) {
    if (name !== "chat-follow" && name !== "control-states") await runFocused(check);
  }
}
