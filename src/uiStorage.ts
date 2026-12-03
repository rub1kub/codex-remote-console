export type UiStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type DesktopUiState = {
  read(key: string, since?: number): { ok: boolean; revision: number; desktopRunId?: string; unchanged?: boolean; known?: boolean; value?: string | null };
  write(key: string, value: string | null): boolean;
  commitWorkspace(revision: number, value: string): number | null;
};

// Browser mode keeps normal origin storage. Electron uses only private app
// state; new edits are not copied into a fresh browser origin on every launch.
export function uiStorage(): UiStorage {
  const native = window.codexRemote?.uiState;
  if (!native) return window.localStorage;
  const write = (key: string, value: string | null) => {
    if (!native.write(key, value)) throw new Error("Could not save desktop UI state.");
  };
  return {
    getItem(key) {
      const result = native.read(key);
      if (!result.ok) throw new Error("Could not read desktop UI state.");
      if (result.known) return result.value ?? null;
      // Only migrate a legacy value accessible to this origin. Never scan
      // other localhost origins, and never resurrect a cleared native value.
      const legacy = window.localStorage.getItem(key);
      if (legacy !== null) write(key, legacy);
      return legacy;
    },
    setItem: write,
    removeItem(key) { write(key, null); }
  };
}
