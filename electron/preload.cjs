const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("codexRemote", {
  uiState: {
    read(key, since) { return ipcRenderer.sendSync("codex-remote:read-ui-state", key, since); },
    commitWorkspace(revision, value) { return ipcRenderer.sendSync("codex-remote:commit-workspace", revision, value); },
    write(key, value) { return ipcRenderer.sendSync("codex-remote:write-ui-state", key, value); }
  },
  openWorkspace(profileId) {
    return ipcRenderer.invoke("codex-remote:open-workspace", profileId);
  },
  setTheme(theme) {
    return ipcRenderer.invoke("codex-remote:set-theme", theme);
  }
});
