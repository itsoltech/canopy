import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentToolSessionDefaultsSchema, type AgentToolSessionDefaults, ui } from "@canopy/contracts";
import { moduleSettings, type StoredModuleState } from "./module-transitions.ts";

export interface SettingsRow {
  /** jsonb written only by this store. */
  settings: Stored;
  version: string | bigint | number;
  updated_at: Date;
}

export interface ProjectRow extends SettingsRow {
  project_id: string;
}

/** Stored JSON: the protobuf JSON of each section. */
export interface Stored extends StoredModuleState {
  attachmentLimits?: JsonValue;
  workerGatewayUrl?: string;
  timezone?: string;
  appearance?: JsonValue;
  threadDefaults?: JsonValue;
  threadSuggestions?: JsonValue;
  modelFavorites?: JsonValue;
  composer?: JsonValue;
  textGeneration?: JsonValue;
  sidebar?: JsonValue;
  general?: JsonValue;
  /** Local to the original owner of a fresh installation. Only explicit choices sync in general. */
  tipsAndExamplesDefault?: boolean;
  cliUpdates?: JsonValue;
  appUpdates?: JsonValue;
  threadRetention?: JsonValue;
  threadAutoArchive?: JsonValue;
  providerLimits?: JsonValue;
  agentToolDefaults?: JsonValue;
  sandboxProfiles?: JsonValue;
}

const appearance = (stored: Stored) =>
  stored.appearance
    ? fromJson(ui.AppearanceSettingsSchema, stored.appearance, { ignoreUnknownFields: true })
    : create(ui.AppearanceSettingsSchema, {});

export const threadDefaults = (stored: Stored) =>
  stored.threadDefaults
    ? fromJson(ui.ThreadDefaultsSchema, stored.threadDefaults, { ignoreUnknownFields: true })
    : create(ui.ThreadDefaultsSchema, {});

const modelFavorites = (stored: Stored) =>
  stored.modelFavorites
    ? fromJson(ui.ModelFavoritesSchema, stored.modelFavorites, { ignoreUnknownFields: true })
    : create(ui.ModelFavoritesSchema, {});

const composer = (stored: Stored) =>
  stored.composer
    ? fromJson(ui.ComposerSettingsSchema, stored.composer, { ignoreUnknownFields: true })
    : create(ui.ComposerSettingsSchema, {});

const savedGeneral = (stored: Stored) =>
  fromJson(ui.GeneralSettingsSchema, stored.general ?? {}, { ignoreUnknownFields: true });

function generalSettings(stored: Stored) {
  const general = savedGeneral(stored);
  general.tipsAndExamples ??= stored.tipsAndExamplesDefault === true;

  return general;
}

/** Older clients omit tips. Newer clients can echo the initial default when editing a confirmation. */
export function storeGeneral(stored: Stored, replacement: ui.GeneralSettings, synced = false) {
  const next = { ...replacement };

  if (!synced) {
    const previous = savedGeneral(stored).tipsAndExamples;

    if (previous !== undefined) next.tipsAndExamples ??= previous;
    else if (next.tipsAndExamples === (stored.tipsAndExamplesDefault === true)) delete next.tipsAndExamples;
  }

  return toJson(ui.GeneralSettingsSchema, next);
}

/** The same protobuf also carries the effective worker grant. Never inherit it from an account. */
export function accountToolDefaults(defaults: AgentToolSessionDefaults): AgentToolSessionDefaults {
  if (!defaults.desktop?.allowPhysicalInput) return defaults;

  return { ...defaults, desktop: { ...defaults.desktop, allowPhysicalInput: false } };
}

export const toUser = (row: SettingsRow | undefined) => {
  const stored = row?.settings ?? {};

  return create(ui.UserSettingsSchema, {
    ...(stored.attachmentLimits && { attachmentLimits: fromJson(ui.AttachmentLimitsSchema, stored.attachmentLimits) }),
    workerGatewayUrl: stored.workerGatewayUrl ?? "",
    timezone: stored.timezone ?? "",
    appearance: appearance(stored),
    threadDefaults: threadDefaults(stored),
    agentToolDefaults: accountToolDefaults(
      fromJson(AgentToolSessionDefaultsSchema, stored.agentToolDefaults ?? {}, {
        ignoreUnknownFields: true,
      }),
    ),
    ...(stored.sandboxProfiles && {
      sandboxProfiles: fromJson(ui.SandboxProfilesSchema, stored.sandboxProfiles, { ignoreUnknownFields: true }),
    }),
    modules: moduleSettings(stored),
    threadRetention: fromJson(ui.ThreadRetentionSettingsSchema, stored.threadRetention ?? {}, {
      ignoreUnknownFields: true,
    }),
    threadAutoArchive: fromJson(ui.ThreadAutoArchiveSettingsSchema, stored.threadAutoArchive ?? {}, {
      ignoreUnknownFields: true,
    }),
    providerLimits: fromJson(ui.ProviderLimitsSettingsSchema, stored.providerLimits ?? {}, {
      ignoreUnknownFields: true,
    }),
    modelFavorites: modelFavorites(stored),
    composer: composer(stored),
    cliUpdates: stored.cliUpdates
      ? fromJson(ui.CliUpdateSettingsSchema, stored.cliUpdates, { ignoreUnknownFields: true })
      : create(ui.CliUpdateSettingsSchema),
    appUpdates: fromJson(ui.AppUpdateSettingsSchema, stored.appUpdates ?? {}, { ignoreUnknownFields: true }),
    general: generalSettings(stored),
    sidebar: stored.sidebar
      ? fromJson(ui.SidebarSettingsSchema, stored.sidebar, { ignoreUnknownFields: true })
      : create(ui.SidebarSettingsSchema),
    textGeneration: stored.textGeneration
      ? fromJson(ui.TextGenerationSettingsSchema, stored.textGeneration, { ignoreUnknownFields: true })
      : create(ui.TextGenerationSettingsSchema),
    version: BigInt(row?.version ?? 0),
    ...(row && { updatedAt: timestampFromDate(new Date(row.updated_at)) }),
  });
};

/** Stored project `threadSuggestions`, read leniently. */
export const readSuggestionSettings = (value: JsonValue) =>
  fromJson(ui.ThreadSuggestionSettingsSchema, value, { ignoreUnknownFields: true });

export const toProject = (projectId: string, row: SettingsRow | undefined) =>
  create(ui.ProjectSettingsSchema, {
    projectId,
    threadDefaults: threadDefaults(row?.settings ?? {}),
    threadSuggestions: row?.settings.threadSuggestions
      ? readSuggestionSettings(row.settings.threadSuggestions)
      : undefined,
    version: BigInt(row?.version ?? 0),
    ...(row && { updatedAt: timestampFromDate(new Date(row.updated_at)) }),
  });
