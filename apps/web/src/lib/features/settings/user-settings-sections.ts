import { AgentToolSessionDefaultsSchema, ui } from "@canopy/contracts";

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
  cliUpdates: ui.CliUpdateSettingsSchema,
  appUpdates: ui.AppUpdateSettingsSchema,
  agentToolDefaults: AgentToolSessionDefaultsSchema,
  sandboxProfiles: ui.SandboxProfilesSchema,
} as const;

export type UserSection = keyof typeof userSchemas;
