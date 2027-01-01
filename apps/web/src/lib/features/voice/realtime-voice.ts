import { Provider, type ui } from "@canopy/contracts";
import { supportsCodexVoiceSelection } from "@canopy/domain/codex-voices";

export type VoiceMode = "default" | "selectable";

export function codexVoiceMode(worker: ui.Worker | undefined, profileId?: string): VoiceMode {
  const instance = worker?.providerInstances.find(
    (entry) => entry.harness === Provider.CODEX && entry.id === (profileId || "native"),
  );

  return supportsCodexVoiceSelection(instance?.status?.version ?? "") ? "selectable" : "default";
}
