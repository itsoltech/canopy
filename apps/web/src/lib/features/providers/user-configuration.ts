import { Provider, ProviderConfigurationMode, type ProviderUserConfiguration } from "@canopy/contracts";
import { codexHomeModes } from "@canopy/domain/provider-instances";

export interface UserConfigurationDraft {
  mode: ProviderConfigurationMode;
  sourcePath: string;
  instructions: boolean;
  skills: boolean;
  hooks: boolean;
}

export const configurationDraftOf = (
  value?: ProviderUserConfiguration,
  harness?: Provider,
): UserConfigurationDraft => ({
  mode:
    value?.mode ||
    (harness === Provider.CODEX ? ProviderConfigurationMode.UNSPECIFIED : ProviderConfigurationMode.ISOLATED),
  sourcePath: value?.sourcePath ?? "",
  instructions: value?.instructions ?? false,
  skills: value?.skills ?? false,
  hooks: value?.hooks ?? false,
});

export function configurationInput(harness: Provider, value: UserConfigurationDraft | undefined) {
  if (!value) return undefined;

  if (harness === Provider.CODEX) return value.mode ? { mode: value.mode } : undefined;

  return harness === Provider.CLAUDE ? { ...value, sourcePath: value.sourcePath.trim() } : undefined;
}

export const configurationModes = [
  {
    value: "isolated",
    label: "Keep settings separate",
    description: "Uses Canopy’s folder for settings and new thread history.",
    mode: ProviderConfigurationMode.ISOLATED,
  },
  {
    value: "local",
    label: "Use local settings",
    description: "Keeps new thread history in Canopy.",
    mode: ProviderConfigurationMode.LOCAL,
  },
  {
    value: "shared",
    label: "Share settings and history",
    description: "Stores new thread history in your Claude Code folder.",
    mode: ProviderConfigurationMode.SHARED,
  },
] as const;

/** Mode changes start with safe import defaults; a stored explicit choice is preserved on load. */
export function selectConfiguration(
  selection: string,
  previous: UserConfigurationDraft | undefined,
  codex: boolean,
): UserConfigurationDraft | undefined {
  const modes = codex ? codexHomeModes : configurationModes;
  const mode = modes.find((option) => option.value === selection)?.mode;

  if (mode === undefined) return undefined;

  if (codex) return { ...configurationDraftOf(), mode };

  return {
    mode,
    sourcePath: previous?.sourcePath ?? "",
    instructions: mode !== ProviderConfigurationMode.ISOLATED,
    skills: mode !== ProviderConfigurationMode.ISOLATED,
    hooks: false,
  };
}
