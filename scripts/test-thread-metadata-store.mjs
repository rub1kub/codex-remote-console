import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = await mkdtemp(path.join(tmpdir(), "codex-metadata-upgrade-"));
process.env.CODEX_REMOTE_CONSOLE_HOME = dir;
const { getThreadMetadata, saveThreadMetadata, savePreferences } = createRequire(import.meta.url)("../build/server/profiles.js");
const legacy = { title: "Только в проекте", pinned: true, hidden: true };
async function seed(ids) {
  await writeFile(path.join(dir, "profiles.json"), JSON.stringify({
    profiles: ids.map(id => ({ id })), threadMetadata: { shared: legacy }
  }));
}
try {
  await seed(["A"]); await savePreferences({});
  let result = await getThreadMetadata();
  assert.deepEqual(result.threadMetadataByProfile.A.shared, legacy);
  assert.deepEqual(result.unassignedThreadIds, []);
  await seed(["A", "B"]); await savePreferences({});
  result = await getThreadMetadata();
  assert.deepEqual(result.threadMetadataByProfile, {}); assert.deepEqual(result.unassignedThreadIds, ["shared"]);
  await saveThreadMetadata("shared", { profileId: "A", title: "Своё" });
  await assert.rejects(saveThreadMetadata("shared", { profileId: "A", assignLegacy: true }));
  await assert.rejects(saveThreadMetadata("shared", { profileId: "missing", pinned: true }));
  assert.deepEqual((await getThreadMetadata()).threadMetadata.shared, legacy);
  await saveThreadMetadata("shared", { profileId: "B", assignLegacy: true });
  result = await getThreadMetadata();
  assert.deepEqual(result.threadMetadataByProfile, { A: { shared: { title: "Своё" } }, B: { shared: legacy } });
  assert.deepEqual(result.unassignedThreadIds, []);
  console.log("thread metadata upgrade and assignment: ok");
} finally {
  await rm(dir, { recursive: true, force: true });
}
