const { mkdir, readFile, rename, writeFile } = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

// No paths or arbitrary storage keys cross the renderer boundary.
const keys = new Set([
  "codex-remote-workspace-state", "codex-remote-ui-state", "codex-remote-active-task",
  "codex-remote-recent-project-paths", "codex-remote-sidebar-collapsed", "codex-remote-sidebar-width"
]);
const maxChars = 5 * 1024 * 1024;

async function openUiState(directory) {
  const desktopRunId = randomUUID(); // shared by all windows until the desktop process exits
  const values = new Map(), writes = new Map(), failed = new Set();
  const revisions = new Map();
  const queued = new Set();
  let timer;
  const file = key => path.join(directory, key + ".json");
  for (const key of keys) {
    try {
      const value = JSON.parse(await readFile(file(key), "utf8"));
      if (value === null || (typeof value === "string" && value.length <= maxChars)) values.set(key, value);
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Could not read a desktop UI setting.");
    }
  }

  function persist(key) {
    if (writes.has(key)) return;
    // At most one asynchronous writer per key. A newer edit arriving during a
    // write replaces the queued snapshot, never the other way around.
    const target = file(key), temp = target + "." + process.pid + ".tmp";
    const write = async () => {
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        let value;
        do {
          value = values.get(key);
          await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
          await rename(temp, target);
        } while (value !== values.get(key));
        failed.delete(key);
      } catch {
        failed.add(key);
        console.warn("Could not save a desktop UI setting.");
      } finally {
        writes.delete(key);
      }
    };
    writes.set(key, write());
  }

  function drain() {
    clearTimeout(timer);
    timer = undefined;
    for (const key of queued) persist(key);
    queued.clear();
  }

  return {
    read(key, since) {
      if (!keys.has(key)) return { ok: false };
      const revision = revisions.get(key) ?? 0;
      if (since === revision) return { ok: true, revision, unchanged: true };
      return { ok: true, revision, desktopRunId, known: values.has(key), value: values.get(key) ?? null };
    },
    write(key, value) {
      if (!keys.has(key) || !(value === null || (typeof value === "string" && value.length <= maxChars))) return false;
      if (values.get(key) !== value || failed.has(key)) {
        revisions.set(key, (revisions.get(key) ?? 0) + 1);
        values.set(key, value); // null remembers a removal even across legacy-origin migration.
        queued.add(key);
        timer ??= setTimeout(drain, 200);
      }
      return true;
    },
    compareAndSet(key, expected, value) {
      if (!keys.has(key) || expected !== (revisions.get(key) ?? 0) || !this.write(key, value)) return null;
      return revisions.get(key) ?? 0;
    },
    hasPendingWrites() { return Boolean(queued.size || writes.size || failed.size); },
    async flush() {
      drain();
      await Promise.all(writes.values());
      for (const key of failed) persist(key);
      await Promise.all(writes.values());
    }
  };
}

module.exports = { openUiState };
