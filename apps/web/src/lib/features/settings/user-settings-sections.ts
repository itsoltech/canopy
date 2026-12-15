import { create, equals } from "@bufbuild/protobuf";
import {
  AgentToolSessionDefaultsSchema,
  BrowserSessionDefaultsSchema,
  DesktopSessionDefaultsSchema,
  SandboxProfileSchema,
  type AgentToolSessionDefaults,
  type SandboxProfile,
  ui,
} from "@canopy/contracts";

export const userSchemas = {
  modules: ui.ModuleSettingsSchema,
  threadDefaults: ui.ThreadDefaultsSchema,
  modelFavorites: ui.ModelFavoritesSchema,
  composer: ui.ComposerSettingsSchema,
  textGeneration: ui.TextGenerationSettingsSchema,
  sidebar: ui.SidebarSettingsSchema,
  general: ui.GeneralSettingsSchema,
  threadRetention: ui.ThreadRetentionSettingsSchema,
  threadAutoArchive: ui.ThreadAutoArchiveSettingsSchema,
  providerLimits: ui.ProviderLimitsSettingsSchema,
  cliUpdates: ui.CliUpdateSettingsSchema,
  appUpdates: ui.AppUpdateSettingsSchema,
  agentToolDefaults: AgentToolSessionDefaultsSchema,
  sandboxProfiles: ui.SandboxProfilesSchema,
} as const;

export type UserSection = keyof typeof userSchemas;

/**
 * Thread defaults on the wire leave out the agent roles opt-in: it has its own patch (agent-roles/save-setting.ts),
 * and the gateway keeps the stored value when a write omits it. A queued save of another default then never replays
 * a stale opt-in under a newer version.
 */
export const withoutAgentRolesFlag = (defaults: ui.ThreadDefaults): ui.ThreadDefaults =>
  create(ui.ThreadDefaultsSchema, { ...defaults, agentRolesEnabled: undefined });

export function patchSandboxProfile(
  current: ui.SandboxProfiles,
  profile: SandboxProfile,
  original?: SandboxProfile,
): ui.SandboxProfiles {
  const existing = current.profiles.find((item) => item.id === profile.id);

  if (original ? !existing || !equals(SandboxProfileSchema, existing, original) : existing) return current;

  if (existing && equals(SandboxProfileSchema, existing, profile)) return current;

  return {
    ...current,
    profiles: original
      ? current.profiles.map((item) => (item.id === profile.id ? profile : item))
      : [...current.profiles, profile],
  };
}

export function removeSandboxProfile(current: ui.SandboxProfiles, profile: SandboxProfile): ui.SandboxProfiles {
  const existing = current.profiles.find((item) => item.id === profile.id);

  if (!existing || !equals(SandboxProfileSchema, existing, profile)) return current;

  return { ...current, profiles: current.profiles.filter((item) => item.id !== profile.id) };
}

export function patchAgentToolDefaults(
  current: AgentToolSessionDefaults,
  change: AgentToolSessionDefaults,
  baseline: AgentToolSessionDefaults,
): AgentToolSessionDefaults {
  const browser = change.browser;
  const previous = baseline.browser;

  if (browser && previous) {
    const resized =
      browser.viewportWidth !== previous.viewportWidth || browser.viewportHeight !== previous.viewportHeight;

    return {
      ...current,
      browser: create(BrowserSessionDefaultsSchema, {
        viewportWidth: resized ? browser.viewportWidth : current.browser?.viewportWidth,
        viewportHeight: resized ? browser.viewportHeight : current.browser?.viewportHeight,
        colorScheme: browser.colorScheme === previous.colorScheme ? current.browser?.colorScheme : browser.colorScheme,
        showWindow: browser.showWindow === previous.showWindow ? current.browser?.showWindow : browser.showWindow,
      }),
    };
  }

  const desktop = change.desktop;
  const before = baseline.desktop;

  if (!desktop || !before) return { ...current, ...change };

  const allowPhysicalInput =
    desktop.allowPhysicalInput === before.allowPhysicalInput ? undefined : desktop.allowPhysicalInput;

  return {
    ...current,
    desktop: create(DesktopSessionDefaultsSchema, {
      app: desktop.app === before.app ? current.desktop?.app : desktop.app,
      allowPhysicalInput: allowPhysicalInput ?? current.desktop?.allowPhysicalInput,
    }),
  };
}
