import type { CodexProfile } from "./types";

type Endpoint = Pick<CodexProfile, "mode" | "port"> & { sshTarget?: string };

// Preserve an omitted port: it can come from an SSH target or config.
export function endpointKey(profile: Endpoint) {
  if (profile.mode === "local") return "local";
  return JSON.stringify([profile.mode, profile.sshTarget?.trim() ?? "", profile.port ?? null]);
}
