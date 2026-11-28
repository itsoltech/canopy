import { isMessage, ScalarType, type DescMessage, type Message } from "@bufbuild/protobuf";
import { reflect } from "@bufbuild/protobuf/reflect";
import { ProviderProfileSchema } from "@canopy/contracts";
import { Effect, Predicate } from "effect";
import { type SqlClient, type SqlError } from "effect/sql";
import { harnessOf } from "../store/instance-config.ts";
import { mapIds } from "../computers/remote-ids.ts";
import { queryFamily } from "../diagnostics/query-context.ts";

/**
 * Instance ids in calls between linked computers (docs/linked-computers.md, "Rekord, klucze i id"). Each computer
 * keeps its own instance ids; on the link they are global. Without an alias or another local id the two are
 * the same, so the translation is the identity.
 */

export type InstanceIds = {
  toGlobal(harness: string, id: string): string;
  toLocal(harness: string, id: string): string;
};

const PROFILE_FIELDS = new Set(["provider_profile_id", "profile_id", "provider_instance"]);

const SOURCE_FIELDS = new Map([
  ["expected_provider_profile_id", "expected_provider"],
  ["previous_profile_id", "previous_provider"],
]);

/** Worker settings that name an instance by `harness` and `id` (stage 6 edits at a worker's home). */
const INSTANCE_REQUESTS = new Set([
  "canopy.ui.v1.SetInstanceWorkerRequest",
  "canopy.ui.v1.SetInstanceWorkersRequest",
  "canopy.ui.v1.StartProviderLoginRequest",
  "canopy.ui.v1.RefreshProvidersRequest",
  "canopy.ui.v1.GetInstanceWorkerRequest",
  "canopy.ui.v1.WorkerInstance",
  "canopy.ui.v1.ProviderInstance",
]);

export type CatalogInstanceIds = InstanceIds & {
  findLocal(harness: string, globalId: string): string | undefined;
  fieldClock(harness: string, globalId: string): string | undefined;
};

export function instanceIds(
  sql: SqlClient.SqlClient,
  owner: string,
  withClock = false,
): Effect.Effect<CatalogInstanceIds, SqlError.SqlError> {
  return Effect.gen(function* () {
    const records = yield* sql<{ global_id: string; local_id: string; clock: string | null }>`SELECT global_id,local_id,
      ${withClock ? sql`fields#>>'{kind,hlc}'` : sql`NULL`} AS clock FROM config_items
      WHERE owner_user_id=${owner}::uuid AND kind='instance' AND unsupported=''`;

    const aliases = yield* sql<{ alias_id: string; global_id: string }>`SELECT alias_id,global_id FROM config_aliases
      WHERE owner_user_id=${owner}::uuid AND kind='instance'`;

    const local = new Map(records.map((r) => [r.global_id, r]));
    const global = new Map(records.map((r) => [`${r.global_id.split(":")[0]}:${r.local_id}`, r.global_id]));
    const alias = new Map(aliases.map((a) => [a.alias_id, a.global_id]));
    const slug = (id: string) => id.slice(id.indexOf(":") + 1);

    const findLocal = (harness: string, id: string) => {
      const key = `${harness}:${id}`;

      return local.get(alias.get(key) ?? key)?.local_id;
    };

    return {
      findLocal,
      fieldClock: (harness: string, id: string) => local.get(`${harness}:${id}`)?.clock ?? undefined,
      toGlobal: (harness: string, id: string) => slug(global.get(`${harness}:${id}`) ?? `${harness}:${id}`),
      toLocal: (harness: string, id: string) => findLocal(harness, id) ?? id,
    };
  }).pipe(queryFamily("config.sync"));
}

/** The harness a message's instance id belongs to, from its sibling `provider` field (enum or name). */
function harnessIn(desc: DescMessage, message: Message, providerField?: string): string | undefined {
  if (isMessage(message, ProviderProfileSchema)) {
    const [provider] = message.providers;

    return message.providers.length === 1 && provider !== undefined ? harnessOf(provider) : undefined;
  }

  const name = providerField ?? (INSTANCE_REQUESTS.has(desc.typeName) ? "harness" : "provider");
  const field = desc.fields.find((f) => f.name === name);

  if (!field) return undefined;
  const value = reflect(desc, message).get(field);

  if (Predicate.isNumber(value)) return harnessOf(value);

  return Predicate.isString(value) ? value : undefined;
}

/** Rewrites instance ids in place; returns whether the message had any. */
export function mapInstanceIds(desc: DescMessage, message: Message, map: (harness: string, id: string) => string) {
  let found = false;
  mapIds(
    desc,
    message,
    (id) => id,
    (d, m) => {
      for (const field of d.fields) {
        const source = SOURCE_FIELDS.get(field.name);

        const named =
          source ||
          PROFILE_FIELDS.has(field.name) ||
          (field.name === "id" && (INSTANCE_REQUESTS.has(d.typeName) || isMessage(m, ProviderProfileSchema)));

        if (!named || field.fieldKind !== "scalar" || field.scalar !== ScalarType.STRING) continue;
        const harness = harnessIn(d, m, source);

        if (!harness) continue;
        const record = reflect(d, m);
        const value = record.get(field);

        if (!Predicate.isString(value) || !value) continue;
        found = true;
        record.set(field, map(harness, value));
      }
    },
  );

  return found;
}
