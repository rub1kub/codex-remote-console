import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { CodexProfile, SecretStoreStatus } from "./types";
import { endpointKey } from "./sshEndpoint";

type SecretRecord = {
  encrypted: string;
  endpoint?: string;
  updatedAt: string;
};

type SecretStore = {
  salt: string;
  profiles: Record<string, SecretRecord>;
};

const electronRequire = createRequire(path.join(process.cwd(), "package.json"));
const dataDir =
  process.env.CODEX_REMOTE_CONSOLE_HOME ??
  path.join(os.homedir(), ".codex-remote-console");
const secretStorePath = path.join(dataDir, "secrets.json");

function now() {
  return new Date().toISOString();
}

function getSafeStorage(): { available: boolean; reason?: string; api?: any } {
  try {
    const electron = electronRequire("electron") as {
      safeStorage?: {
        isEncryptionAvailable: () => boolean;
        getSelectedStorageBackend?: () => string;
        encryptString: (plainText: string) => Buffer;
        decryptString: (encrypted: Buffer) => string;
      };
    };
    const api = electron.safeStorage;
    if (!api) return { available: false, reason: "Electron safeStorage недоступен." };
    if (!api.isEncryptionAvailable()) {
      return { available: false, reason: "Шифрование safeStorage недоступно в этой системе." };
    }
    if (process.platform === "linux" && api.getSelectedStorageBackend?.() === "basic_text") {
      return { available: false, reason: "Для сохранения пароля включите системную связку ключей." };
    }
    return { available: true, api };
  } catch {
    return { available: false, reason: "Безопасное хранение доступно только в Electron-сборке." };
  }
}

async function readStore(): Promise<SecretStore> {
  try {
    const raw = await readFile(secretStorePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<SecretStore>;
    return {
      salt: typeof parsed.salt === "string" ? parsed.salt : randomUUID(),
      profiles:
        parsed.profiles && typeof parsed.profiles === "object"
          ? parsed.profiles as Record<string, SecretRecord>
          : {}
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { salt: randomUUID(), profiles: {} };
    }
    throw error;
  }
}

async function writeStore(store: SecretStore) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const temporaryPath = `${secretStorePath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(store, null, 2)}\n`, {
    mode: 0o600
  });
  await rename(temporaryPath, secretStorePath);
}

let pendingWrite = Promise.resolve();
function mutateSecrets(mutate: (store: SecretStore) => boolean) {
  const result = pendingWrite.then(async () => {
    const store = await readStore();
    if (mutate(store)) await writeStore(store);
  });
  pendingWrite = result.catch(() => {});
  return result;
}

function endpointDigest(profile: CodexProfile) {
  return createHash("sha256").update(endpointKey(profile)).digest("hex");
}

export async function getSecretStatus(): Promise<SecretStoreStatus> {
  const safeStorage = getSafeStorage();
  const store = await readStore();
  return {
    available: safeStorage.available,
    reason: safeStorage.reason,
    storedProfileIds: Object.keys(store.profiles)
  };
}

export async function saveProfileSecret(profile: CodexProfile, password: string) {
  if (profile.mode !== "ssh" || !password) throw new Error("Нужны SSH-профиль и непустой пароль.");

  const safeStorage = getSafeStorage();
  if (!safeStorage.available || !safeStorage.api) {
    throw new Error(safeStorage.reason || "Безопасное хранение недоступно.");
  }

  const encrypted = safeStorage.api.encryptString(password).toString("base64");
  await mutateSecrets(store => {
    store.profiles[profile.id] = { encrypted, endpoint: endpointDigest(profile), updatedAt: now() };
    return true;
  });
  return getSecretStatus();
}

export async function readProfileSecret(profile: CodexProfile) {
  if (profile.mode !== "ssh") return undefined;
  const store = await readStore();
  const record = store.profiles[profile.id];
  if (!record?.encrypted || (record.endpoint && record.endpoint !== endpointDigest(profile))) return undefined;

  const safeStorage = getSafeStorage();
  if (!safeStorage.available || !safeStorage.api) return undefined;
  try {
    return safeStorage.api.decryptString(Buffer.from(record.encrypted, "base64")) || undefined;
  } catch {
    return undefined;
  }
}

export async function deleteProfileSecret(profileId: string) {
  await forgetProfileSecret(profileId);
  return getSecretStatus();
}

export function forgetProfileSecret(profileId: string) {
  return mutateSecrets(store => {
    if (!Object.hasOwn(store.profiles, profileId)) return false;
    delete store.profiles[profileId];
    return true;
  });
}
