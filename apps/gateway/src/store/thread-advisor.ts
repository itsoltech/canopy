import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { AdvisorConfigSchema, type AdvisorConfig } from "@canopy/contracts";
import { supportsAdvisor } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { ThreadRow } from "./rows.ts";

export function advisorProblem(advisor?: AdvisorConfig): string | undefined {
  if (!advisor?.model) return;

  if (!supportsAdvisor(advisor.provider)) return "Choose a supported advisor provider.";

  if (
    advisor.model.length > 200 ||
    advisor.model.trim() !== advisor.model ||
    advisor.providerProfileId.length > 100 ||
    /\p{Cc}/u.test(advisor.model + advisor.providerProfileId)
  )
    return "Choose a valid advisor model and provider instance.";

  return undefined;
}

export function storedAdvisor(value: JsonValue | undefined) {
  if (value == null) return;
  const advisor = fromJson(AdvisorConfigSchema, value, { ignoreUnknownFields: true });

  if (advisor.model) advisor.providerProfileId ||= "native";

  return advisor;
}

export const storeAdvisor = (value?: AdvisorConfig) =>
  toJson(
    AdvisorConfigSchema,
    value?.model
      ? create(AdvisorConfigSchema, { ...value, providerProfileId: value.providerProfileId || "native" })
      : create(AdvisorConfigSchema),
  );

export function creationAdvisor(
  sql: SqlClient.SqlClient,
  owner: string,
  project: string,
  requested?: AdvisorConfig,
  source?: Pick<ThreadRow, "settings">,
) {
  return Effect.gen(function* () {
    if (requested) return storeAdvisor(requested);

    if (source) return source.settings.advisor ?? storeAdvisor();

    const [row] = yield* sql<{ advisor: JsonValue | null }>`
      SELECT coalesce(
        (SELECT p.settings #> '{threadDefaults,advisor}' FROM project_settings p
         JOIN projects owned ON owned.id=p.project_id
         WHERE p.project_id=${project}::uuid AND owned.owner_user_id=${owner}::uuid),
        (SELECT u.settings #> '{threadDefaults,advisor}' FROM user_settings u WHERE u.user_id=${owner}::uuid)
      ) AS advisor`;

    return row?.advisor ?? storeAdvisor();
  });
}
