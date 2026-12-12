// WebRTC uses Realtime V1. Only the v1 entries from thread/realtime/listVoices work here.
export const codexVoices = ["arbor", "breeze", "cove", "ember", "juniper", "maple", "sol", "spruce", "vale"] as const;

export type CodexVoice = (typeof codexVoices)[number];

export function codexVoice(value: string) {
  return codexVoices.find((voice) => voice === value);
}
