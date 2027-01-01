import {
  type ResearchConfig,
  researchAssetRef,
  researchConfig,
  researchPlanReply,
  researchStrategies,
} from "@canopy/domain/autoresearch";
import { providerKeys } from "@canopy/ui/providers";
import { planValues } from "@canopy/ui/autoresearch-plans";
import { Option, Schema } from "effect";
import { modelOption } from "#lib/features/models/catalog.ts";
import type { RunSetup } from "./setup.svelte.ts";

// Collect only editable fields. A half-written setup need not be a valid ResearchConfig.
// NumberControl uses null for an empty field and NaN for an invalid one. Never turn
// the latter into an empty (unlimited) budget on a JSON round trip.
const number = Schema.NullOr(Schema.NumberFromString);
const direction = Schema.Literals(["min", "max"]);
const strings = Schema.Array(Schema.String);
const uuid = Schema.String.check(Schema.isUUID());

const fields = Schema.Struct({
  mode: Schema.Literals(["sources", "measure", "scenario"]),
  strategy: Schema.Literals(researchStrategies),
  directed: Schema.Boolean,
  advanced: Schema.Record(Schema.String, Schema.String),
  fleet: Schema.Struct({
    enabled: Schema.Boolean,
    autoAgents: Schema.Boolean,
    workspaceIds: strings,
    parallelism: Schema.String,
    dataPaths: Schema.String,
    outputPaths: Schema.String,
    reuse: Schema.Array(researchAssetRef),
    poolId: Schema.String,
    count: Schema.String,
    maxCostUsd: Schema.String,
  }),
  branch: Schema.optional(Schema.Struct({ id: Schema.String, index: Schema.Number, revision: Schema.String })),
  scenarioPath: Schema.String,
  question: Schema.String,
  rounds: number,
  unlimited: Schema.Boolean,
  maxMinutes: number,
  budgetUsd: number,
  target: number,
  patience: number,
  stopOnExhaustion: Schema.Boolean,
  projectId: Schema.String,
  workspaceId: Schema.String,
  selected: Schema.optional(
    Schema.Struct({
      provider: Schema.Literals(providerKeys),
      profileId: Schema.String,
      profileName: Schema.String,
      model: Schema.String,
    }),
  ),
  evaluator: Schema.String,
  metric: Schema.String,
  direction,
  seed: number,
  timeoutSeconds: number,
  guard: Schema.Boolean,
  guardMetric: Schema.String,
  guardDirection: direction,
  guardLimit: number,
  shareCache: Schema.Boolean,
  cacheFromRunId: Schema.String,
});

export const captureSetup = Schema.encodeSync(fields);
const decodeFields = Schema.decodeSync(fields);

export function restoreFields(setup: RunSetup, saved: typeof fields.Encoded) {
  const { selected, advanced, ...values } = decodeFields(saved);
  Object.assign(setup, values);
  setup.advanced = { ...planValues(), ...advanced };

  if (selected) {
    const { provider, profileId, profileName, model } = selected;
    setup.selected =
      setup.options.find((o) => o.provider === provider && o.profileId === profileId && o.model === model) ??
      modelOption(provider, profileId, profileName, model, setup.models);
  }
}

const record = Schema.Struct({
  id: uuid,
  updated: Schema.Finite,
  fields: Schema.toEncoded(fields),
  editing: Schema.Boolean,
  cursors: strings,
  input: Schema.String,
  messages: Schema.Array(Schema.Struct({ from: Schema.Literals(["You", "Agent"]), text: Schema.String })),
  turn: Schema.optional(Schema.Struct({ id: uuid, draft: researchConfig, reply: researchPlanReply })),
  attempt: Schema.optional(Schema.Struct({ id: uuid, settings: Schema.String })),
});

export type DraftRecord = typeof record.Type;

// Restoring JSON can reorder fields and drops optional keys with undefined values.
// Compare the wire representations and treat a partially edited config as stale.
const configJson = Schema.encodeOption(Schema.fromJsonString(researchConfig));

export function sameConfig(current: ResearchConfig, sent: ResearchConfig) {
  const value = configJson(current);

  return Option.isSome(value) && Option.contains(configJson(sent), value.value);
}

const decode = Schema.decodeSync(Schema.fromJsonString(record));

export function draftStorage(scope: string) {
  const prefix = `canopy:research-drafts:v1:${scope}:`;

  function load() {
    const drafts: DraftRecord[] = [];

    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);

        if (!key?.startsWith(prefix)) continue;

        try {
          const saved = decode(sessionStorage.getItem(key) ?? "");
          decodeFields(saved.fields);

          if (key === prefix + saved.id) drafts.push(saved);
        } catch {
          // A damaged entry must not hide the other drafts.
        }
      }
    } catch {
      // Storage can be disabled. The in-memory collection still survives navigation.
    }

    return drafts.sort((a, b) => b.updated - a.updated);
  }

  function write(id: string, value?: DraftRecord) {
    const key = prefix + id;

    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);

      return true;
    } catch {
      return false;
    }
  }

  return { load, write };
}
