import assert from "node:assert/strict";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import ssh2 from "ssh2";

// Never use real profiles, a real SSH host, or a macOS user's Keychain.
const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(tmpdir(), "codex-remote-password-"));
const data = path.join(scratch, "profiles");
const name = "Проверка пароля";
const generated = () => " " + randomUUID() + " ";
const initial = generated(), replacement = generated(), temporary = generated();
let app, page, expected = replacement, accepted = 0, incorrect = 0, profileLeaked = false;
const peers = new Set();
const ssh = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync("ed25519").private] }, peer => {
  peers.add(peer);
  peer.on("error", () => {}).on("close", () => peers.delete(peer));
  peer.on("authentication", attempt => {
    if (attempt.method !== "password") return attempt.reject(["password"]);
    const seen = Buffer.from(attempt.password), wanted = Buffer.from(expected);
    if (attempt.username === "fixture" && seen.length === wanted.length && timingSafeEqual(seen, wanted)) {
      accepted++; attempt.accept();
    } else { incorrect++; attempt.reject(["password"]); }
  }).on("ready", () => peer.end()); // No shell and no commands are run.
});

async function startApp() {
  const binary = process.env.CODEX_REMOTE_TEST_EXECUTABLE;
  app = await electron.launch({
    ...(binary ? { executablePath: binary } : {}),
    args: [...(binary ? [] : [root]), "--use-mock-keychain", "--user-data-dir=" + path.join(scratch, "browser")],
    env: { ...process.env, CODEX_REMOTE_CONSOLE_HOME: data }, timeout: 25_000
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  assert.equal(new URL(page.url()).hostname, "127.0.0.1");
  page.on("request", req => {
    if (/^\/api\/profiles(?:\/[^/]+)?$/.test(new URL(req.url()).pathname) && req.postData()?.includes('"password"')) profileLeaked = true;
  });
}
async function stopApp() { if (app) { await app.close(); app = undefined; } }
async function api(route) {
  const res = await page.request.get(new URL("/api/" + route, page.url()).href);
  assert(res.ok()); return res.json();
}
const form = () => page.locator("form.profile-modal");
const input = () => form().locator("input[type=password]");
async function edit() {
  await page.getByRole("button", { name: new RegExp("^" + name + "\\.") }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Изменить" }).click();
  await form().waitFor();
}
async function submit() {
  await form().getByRole("button", { name: "Сохранить", exact: true }).click();
  await form().waitFor({ state: "detached" });
}
async function connectAndCheckPassword() {
  const start = accepted;
  await page.getByRole("button", { name: "Подключить «" + name + "»" }).click();
  const end = Date.now() + 6000;
  while (accepted === start && !incorrect && Date.now() < end) await new Promise(r => setTimeout(r, 40));
  assert(accepted > start && !incorrect, "Loopback SSH did not receive the expected password");
}

try {
  await mkdir(data);
  await writeFile(path.join(data, "profiles.json"), JSON.stringify({ profiles: [], preferences: {
    animations: false, autoCheckUpdates: false, autoCheckAppUpdates: false
  } }));
  await new Promise((resolve, reject) => { ssh.once("error", reject); ssh.listen(0, "127.0.0.1", resolve); });
  await startApp();
  assert((await api("secrets")).secrets.available, "Native test needs an available secure test store");
  await page.getByTitle("Добавить проект", { exact: true }).click();
  await form().getByLabel(/Название проекта/).fill(name);
  await form().getByLabel("Сервер", { exact: true }).fill("fixture@127.0.0.1");
  await form().getByText("Параметры SSH", { exact: true }).click();
  await form().getByLabel("Порт", { exact: true }).fill(String(ssh.address().port));
  await form().locator(".folder-path-row input").fill("/fixture");
  await input().fill(initial);
  assert.equal((await api("secrets")).secrets.storedProfileIds.length, 0, "Typing alone wrote a secret");
  await submit();
  const [profile] = (await api("profiles")).profiles;
  const storedIds = async () => (await api("secrets")).secrets.storedProfileIds;
  assert.deepEqual(await storedIds(), [profile.id]);
  const disk = () => readFile(path.join(data, "secrets.json"), "utf8");
  const firstRecord = await disk();
  await edit(); assert(!(await input().inputValue()), "Editing disclosed a saved password");
  await input().fill(temporary); await form().getByRole("button", { name: "Закрыть форму проекта" }).click();
  assert((await disk()) === firstRecord, "Cancel changed the stored password");
  await edit(); await submit();
  assert((await disk()) === firstRecord, "An empty edit replaced the stored password");
  await edit(); await input().fill(replacement); await submit();
  assert((await disk()) !== firstRecord, "A new password did not replace the saved one");
  for (const source of [await disk(), await readFile(path.join(data, "profiles.json"), "utf8"),
    JSON.stringify(await api("profiles/export")), await page.evaluate(() => JSON.stringify(localStorage))]) {
    assert(![initial, replacement, temporary].some(v => source.includes(v.trim())), "Plaintext escaped the secure store");
  }
  assert(!profileLeaked, "The profile API received a password");

  await stopApp(); await startApp();
  await edit();
  assert(!(await input().inputValue()));
  await form().getByText("Пароль уже сохранён.", { exact: false }).waitFor();
  await form().getByRole("button", { name: "Закрыть форму проекта" }).click();
  await connectAndCheckPassword();

  const beforeFailure = await disk();
  const url = "**/api/secrets/" + profile.id;
  await page.route(url, route => route.fulfill({ status: 503, json: { error: "Secure store unavailable" } }));
  await edit(); await input().fill(temporary); await submit();
  await page.getByText(/В этом окне он доступен до закрытия/).waitFor();
  assert((await disk()) === beforeFailure, "A failed write altered the previous record");
  expected = temporary;
  await connectAndCheckPassword();
  await page.unroute(url);
  await page.getByTitle("Добавить проект", { exact: true }).click();
  assert(!(await input().inputValue()), "A new project inherited a temporary password");
  await input().fill(generated());
  await form().getByLabel("Где работать").selectOption("local");
  await form().getByLabel(/Название проекта/).fill("Локальная папка");
  await form().locator(".folder-path-row input").fill("/fixture-local");
  await submit();
  assert.deepEqual(await storedIds(), [profile.id], "A local project wrote an SSH password");
  await edit();
  await form().getByLabel("Сервер", { exact: true }).fill("other@127.0.0.1");
  await submit();
  assert.deepEqual(await storedIds(), [], "A changed SSH destination inherited the previous password");
  const stale = await page.request.post(new URL("/api/secrets/" + profile.id, page.url()).href, {
    headers: { "If-Match": JSON.stringify(profile.updatedAt) }, data: { password: generated() }
  });
  assert.equal(stale.status(), 412);
  assert.deepEqual(await storedIds(), [], "A stale window wrote a password for another destination");
  assert(!profileLeaked);
  console.log("profile password: native save/restart/SSH, rotation, cancel, failure and destination change: ok");
} finally {
  try { await stopApp(); } finally {
    for (const peer of peers) peer.end();
    if (ssh.address()) await new Promise(resolve => ssh.close(resolve));
    await rm(scratch, { recursive: true, force: true });
  }
}
