import { supportedServiceTier } from "#lib/features/models/service-tier.ts";
import type { ModelOption } from "#lib/features/models/catalog.ts";
import type { BotAppearance } from "../mascot.ts";
import type { BotStarter } from "./starters.ts";

export { nameError, appearanceError } from "@canopy/client-state/bot-draft";

/** Adapter boundary: the caller supplies available instances and their existing picker options. */
export interface BotProviderInstance {
  /** The models' provider and profile key, for example `CODEX:native`. */
  readonly id: string;
  readonly models: readonly ModelOption[];
  readonly modelsByWorker?: ReadonlyMap<string, readonly ModelOption[]>;
  readonly automaticModels?: readonly ModelOption[];
  /** Choices every eligible local worker can run when using Automatic placement. */
  readonly readyAutomaticModels?: readonly ModelOption[];
  readonly readyModelsByWorker?: ReadonlyMap<string, readonly ModelOption[]>;
}

export interface BotAppearanceDraft extends BotAppearance {
  name: string;
}

export interface BotModelDraft {
  providerInstanceId: string;
  workerId: string;
  model: string;
  /** undefined means the selected model's default. */
  effort: string | undefined;
  serviceTier?: string | undefined;
}

export interface CreateBotDraft extends BotAppearanceDraft, BotModelDraft {
  instructions: string;
  starter: BotStarter["slug"];
}

export interface MascotGenerationInput {
  prompt: string;
  referenceImage?: Uint8Array;
}

export type GenerateMascot = (input: MascotGenerationInput, signal: AbortSignal) => Promise<string>;

export type GenerateDraftMascot = (draft: BotModelDraft, ...args: Parameters<GenerateMascot>) => Promise<string>;

export interface MascotGeneration {
  run?: GenerateMascot;
  unavailable?: string;
  allowReferenceImage?: boolean;
}

/** Revalidate against live props immediately before invoking the caller. */
export function selectionError(
  instances: readonly BotProviderInstance[],
  instanceId: string,
  option: ModelOption | undefined,
  effort: string | undefined,
  serviceTier?: string | undefined,
): string | undefined {
  const instance = instances.find((i) => i.id === instanceId);

  if (!instance || !option || !instance.models.some((m) => m.key === option.key))
    return "Choose an available provider instance and model.";

  if (effort !== undefined && !option.efforts.some((e) => e.id === effort))
    return "Choose an effort supported by this model.";

  if (serviceTier && serviceTier !== supportedServiceTier(option, serviceTier))
    return "Choose a speed supported by this model.";

  return undefined;
}
