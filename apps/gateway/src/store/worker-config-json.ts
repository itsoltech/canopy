import { acpProviderConfig } from "./acp-instances.ts";
import { Provider } from "@canopy/contracts";
import { Schema } from "effect";

const Rest = [Schema.Record(Schema.String, Schema.Json)] as const;

const StoredEnv = Schema.StructWithRest(
  Schema.Struct({
    name: Schema.optional(Schema.String),
    secret: Schema.optional(Schema.Boolean),
    value: Schema.optional(Schema.Json),
  }),
  Rest,
);

const StoredProfile = Schema.StructWithRest(
  Schema.Struct({
    id: Schema.optional(Schema.String),
    providers: Schema.optional(Schema.Array(Schema.Union([Schema.String, Schema.Number]))),
    displayName: Schema.optional(Schema.String),
    disabled: Schema.optional(Schema.Boolean),
    apiKey: Schema.optional(Schema.Json),
    env: Schema.optional(Schema.Array(StoredEnv)),
  }),
  Rest,
);

/**
 * worker_configs.config: the WorkerConfig in protobuf JSON form, where a profile's apiKey (and an env value) may be a
 * `{"secretRef": id}` placeholder instead of plaintext.
 */
export const StoredWorkerConfig = Schema.StructWithRest(
  Schema.Struct({ profiles: Schema.optional(Schema.Array(StoredProfile)) }),
  Rest,
);

export type StoredWorkerConfig = typeof StoredWorkerConfig.Type;

export type StoredProfile = typeof StoredProfile.Type;

/** Recheck executable ownership before resolving secrets, including configurations cached before a reassignment. */
export function scopedWorkerConfig(config: StoredWorkerConfig, acp: Readonly<Record<string, boolean>>) {
  const acpProfile = (p: StoredProfile) => p.providers?.some((v) => v === "PROVIDER_ACP" || v === Provider.ACP);

  const profiles = config.profiles?.filter(
    (p) =>
      !acpProfile(p) ||
      (p.providers?.length === 1 && !!p.id && Object.hasOwn(acp, p.id) && (acp[p.id] || p.disabled === true)),
  );

  return {
    ...config,
    profiles,
    acp: profiles?.some((p) => acpProfile(p) && !p.disabled) ? acpProviderConfig(config["acp"], true) : undefined,
  };
}

export const storedWorkerConfig = Schema.decodeUnknownOption(StoredWorkerConfig);
