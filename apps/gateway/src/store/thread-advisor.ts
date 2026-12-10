import { isSqlite } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { AdvisorConfigSchema, ui, type AdvisorConfig } from "@canopy/contracts";
import { userAdvisorForProject } from "@canopy/domain/new-thread-choices";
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

  if (advisor.effort && (advisor.effort.length > 40 || !/^[a-z][a-z0-9_-]*$/.test(advisor.effort)))
    return "Choose a valid reasoning effort for the advisor.";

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
  placement: { id: string; kind: string },
  requested?: AdvisorConfig,
  source?: Pick<ThreadRow, "settings">,
) {
  return Effect.gen(function* () {
    if (requested) return storeAdvisor(requested);

    if (source) return source.settings.advisor ?? storeAdvisor();

    const [row] = yield* sql<{ project_advisor: JsonValue | null; user_defaults: JsonValue | null }>`
      SELECT
        (SELECT ${isSqlite(sql) ? sql`p.settings -> '$.threadDefaults.advisor'` : sql`p.settings #> '{threadDefaults,advisor}'`} FROM project_settings p
         JOIN projects owned ON owned.id=p.project_id
         WHERE p.project_id=${placement.id} AND owned.owner_user_id=${owner}) AS project_advisor,
        (SELECT u.settings -> 'threadDefaults' FROM user_settings u WHERE u.user_id=${owner}) AS user_defaults`.pipe(
      Effect.map(jsonRows(sql, "project_advisor", "user_defaults")),
    );

    if (row?.project_advisor != null) return row.project_advisor;

    const defaults = row?.user_defaults
      ? fromJson(ui.ThreadDefaultsSchema, row.user_defaults, { ignoreUnknownFields: true })
      : undefined;

    return storeAdvisor(userAdvisorForProject(defaults, placement));
  });
}
