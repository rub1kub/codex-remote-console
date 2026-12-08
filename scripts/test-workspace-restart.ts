import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openUiState } from "../electron/ui-state.cjs";
import {
  openWorkspaceView, WORKSPACE_STATE_STORAGE_KEY as key, type WorkspaceTaskRecord
} from "../src/workspaceState";

const directory = await mkdtemp(path.join(tmpdir(), "codex-remote-restart-"));
let store = await openUiState(directory);
Object.defineProperty(globalThis, "window", { value: {
  codexRemote: { uiState: {
    read: (k: string, since?: number) => store.read(k, since),
    write: (k: string, v: string) => store.write(k, v),
    commitWorkspace: (revision: number, v: string) => store.compareAndSet(key, revision, v)
  } }, localStorage: { getItem: () => null }
} });
const task = (id: string, status: WorkspaceTaskRecord["status"], startedAt?: number): WorkspaceTaskRecord =>
  ({ id, profileId: "qa", threadId: "chat", title: id, createdAt: 1, updatedAt: 3, unread: false, startedAt, status });
try {
  const first = openWorkspaceView();
  const tasks = [task("active", "running", 2), task("approval", "waiting", 2), task("queued", "waiting"),
    { ...task("done", "completed", 2), completedAt: 3, chatTitle: "  Модуль оплаты  " },
    { ...task("failed", "failed", 2), completedAt: 3 }];
  const drafts = { "qa:chat": { text: "Не отправлять", updatedAt: 4 } };
  assert(first.save({ ...first.initial, tasks, drafts }));
  const secondWindow = openWorkspaceView();
  assert.deepEqual(secondWindow.initial.tasks.map(t => t.status), tasks.map(t => t.status));
  await store.flush();
  store = await openUiState(directory);
  const reopened = openWorkspaceView();
  assert.deepEqual(reopened.initial.tasks.map(t => t.status), ["unconfirmed", "unconfirmed", "interrupted", "completed", "failed"]);
  assert(reopened.initial.tasks.slice(0, 3).every(t => !t.completedAt));
  assert.deepEqual(reopened.initial.drafts, drafts);
  assert.deepEqual(reopened.initial.tasks.slice(3), secondWindow.initial.tasks.slice(3));
  assert.equal(reopened.initial.tasks[3].chatTitle, "Модуль оплаты");
  assert.equal(reopened.initial.tasks[4].chatTitle, undefined);
  const next = task("new", "running", 5);
  assert(reopened.save({ ...reopened.initial, tasks: [next, ...reopened.initial.tasks] }));
  assert.deepEqual(openWorkspaceView().initial.tasks.map(t => t.status), ["running", "unconfirmed", "unconfirmed", "interrupted", "completed", "failed"]);
  // Upgrading from a build predating process identifiers also recovers stale work.
  const old = JSON.parse(store.read(key).value);
  delete old.desktopRunId;
  assert(store.write(key, JSON.stringify(old)));
  assert.equal(openWorkspaceView().initial.tasks[0].status, "unconfirmed");
  console.log("workspace restart: cold, live second window, legacy state and retained history passed");
} finally {
  await store.flush();
  await rm(directory, { recursive: true, force: true });
}
