import { satisfies } from "semver";

// Shared subset of voices.v3 from thread/realtime/listVoices across supported Codex versions.
export const codexVoices = ["arbor", "breeze", "cove", "ember", "juniper", "maple", "sol", "spruce", "vale"] as const;

export type CodexVoice = (typeof codexVoices)[number];

export function codexVoice(value: string) {
  return codexVoices.find((voice) => voice === value);
}

// Realtime V3 fixes the voice at startup. Codex removed the startup option in 0.174.
export function supportsCodexVoiceSelection(version: string) {
  return satisfies(version, ">=0.164.0 <0.174.0");
}
