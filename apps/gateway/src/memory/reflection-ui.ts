import { coreBackgroundFailure } from "../core/core-broadcast.ts";
import { rowLock, isSqlite, secondsFromNow } from "../store/storage-sql.ts";
import { messageTimestamp, jsonRows, wallTime, arrayParam } from "../sql-values.ts";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { UiHandlers } from "../api/ui-service.ts";
import { unwrap } from "../api/ui-errors.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { INSTANCE_ID, NATIVE_ID } from "../store/instance-config.ts";
import { SettingsConflict } from "../store/index.ts";
import { uuid } from "./model.ts";
import { noteReviewSnapshot, resolveNoteSuggestion } from "./note-review-ui.ts";
import { cancelReflection } from "./reflection-generation.ts";
import { reflectionProfiles } from "./reflection-profiles.ts";
import { resolveHabit, suggestionsFor } from "./reflection-review.ts";

const DEFAULT_INTERVAL_MINUTES = 1_440;
const INTERVALS = new Set([60, 360, 720, DEFAULT_INTERVAL_MINUTES, 4_320, 10_080]);

interface SettingsRow {
  worker_id: string | null;
  enabled: boolean;
  review_notes: boolean;
  review_thread_history: boolean;
  interval_minutes: number;
  project_ids: string[];
  provider: Provider;
  profile_id: string;
  model: string;
  effort: string;
  revision: number;
  next_run_at: Date | null;
  last_run_at: Date | null;
  last_run_state: string;
}

function settingsMessage(row: SettingsRow | undefined): ui.MemoryReflectionSettings {
  if (!row)
    return create(ui.MemoryReflectionSettingsSchema, {
      intervalMinutes: DEFAULT_INTERVAL_MINUTES,
      reviewThreadHistory: false,
    });

  return create(ui.MemoryReflectionSettingsSchema, {
    enabled: Boolean(row.enabled),
    reviewNotes: Boolean(row.review_notes),
    reviewThreadHistory: Boolean(row.review_thread_history),
    intervalMinutes: row.interval_minutes,
    projectIds: row.project_ids,
    workerId: row.worker_id ?? "",
    provider: row.provider,
    profileId: row.profile_id,
    model: row.model,
    effort: row.effort,
    revision: row.revision,
    ...(row.next_run_at && { nextRunAt: messageTimestamp(row.next_run_at) }),
    ...(row.last_run_at && { lastRunAt: messageTimestamp(row.last_run_at) }),
    lastRunState: row.last_run_state,
  });
}

function settingsRows(sql: SqlClient.SqlClient, owner: string, lock = false) {
  const review = isSqlite(sql)
    ? sql`coalesce(r.enabled,0) AS review_notes,coalesce(r.thread_history,0) AS review_thread_history`
    : sql`false AS review_notes,false AS review_thread_history`;

  const join = isSqlite(sql) ? sql`LEFT JOIN memory_note_reviews r USING(owner_user_id)` : sql``;

  return sql<SettingsRow>`SELECT s.*,${review} FROM memory_reflection_settings s ${join} WHERE s.owner_user_id=${owner}
    ${lock ? rowLock(sql, sql`FOR UPDATE`) : sql``}`.pipe(Effect.map(jsonRows(sql, "project_ids")));
}

function projectsFor(sql: SqlClient.SqlClient, owner: string) {
  return sql<{ id: string; name: string }>`SELECT id,name FROM projects
    WHERE owner_user_id=${owner} AND kind='project' AND archived_at IS NULL AND NOT config_deleted
    ORDER BY name,id`;
}

function reflectionModels(sql: SqlClient.SqlClient, owner: string) {
  return reflectionProfiles(sql, owner).pipe(
    Effect.map((profiles) =>
      profiles.flatMap(({ worker, profile }) =>
        profile.models
          .filter((model) => model.id && !model.hidden)
          .map((model) =>
            create(ui.MemoryReflectionModelSchema, {
              workerId: worker.id,
              workerName: worker.name,
              provider: profile.provider,
              profileId: profile.profileId || NATIVE_ID,
              model: model.id,
              label: model.displayName || model.id,
              efforts: model.efforts,
            }),
          ),
      ),
    ),
  );
}

type SettingsInput = Pick<
  ui.MemoryReflectionSettings,
  | "enabled"
  | "reviewNotes"
  | "reviewThreadHistory"
  | "intervalMinutes"
  | "projectIds"
  | "workerId"
  | "provider"
  | "profileId"
  | "model"
  | "effort"
  | "revision"
>;

function checkedSettings(input: ui.MemoryReflectionSettings | undefined): SettingsInput {
  if (!input || !INTERVALS.has(input.intervalMinutes)) throw new Invalid("Choose a valid reflection schedule.");
  const { enabled, intervalMinutes, provider, profileId, model, effort, revision } = input;
  const projectIds = [...new Set(input.projectIds.map(uuid))];

  if (enabled && !projectIds.length) throw new Invalid("Select at least one project.");

  if (
    provider === Provider.UNSPECIFIED
      ? enabled || input.reviewNotes || profileId || model || effort
      : !supportsIsolatedRuns(provider) || !profileId
  )
    throw new Invalid("Choose a reflection provider profile.");

  if (
    (profileId && !INSTANCE_ID.test(profileId)) ||
    model.length > 200 ||
    model.includes("\0") ||
    (effort && (!model || !/^[a-z][a-z0-9_-]{0,39}$/.test(effort)))
  )
    throw new Invalid("Choose a valid reflection model and effort.");

  return {
    enabled,
    reviewNotes: input.reviewNotes,
    reviewThreadHistory: input.reviewThreadHistory,
    intervalMinutes,
    projectIds,
    workerId: input.workerId ? uuid(input.workerId) : "",
    provider,
    profileId,
    model,
    effort,
    revision,
  };
}

function sameModel(input: SettingsInput, old: SettingsRow | undefined) {
  return (
    old?.provider === input.provider &&
    old.profile_id === input.profileId &&
    old.model === input.model &&
    old.effort === input.effort
  );
}

function validateSelection(
  sql: SqlClient.SqlClient,
  owner: string,
  input: SettingsInput,
  old: SettingsRow | undefined,
) {
  return Effect.gen(function* () {
    const projects = new Set((yield* projectsFor(sql, owner)).map((project) => project.id));
    const previous = new Set(input.enabled ? [] : old?.project_ids);

    if (input.projectIds.some((id) => !projects.has(id) && !previous.has(id)))
      return yield* Effect.fail(new Invalid("Choose projects available on this computer."));

    // Allow turning reflection off when a saved project or provider has become unavailable.
    if (input.provider === Provider.UNSPECIFIED) return null;

    if (!input.enabled && !input.reviewNotes && sameModel(input, old))
      return input.workerId === old?.worker_id ? input.workerId : null;
    const models = yield* reflectionModels(sql, owner);

    const eligible = models.filter(
      (model) =>
        model.provider === input.provider &&
        model.profileId === input.profileId &&
        (!input.model || model.model === input.model) &&
        (!input.effort || model.efforts.includes(input.effort)),
    );

    if (!eligible.length)
      return yield* Effect.fail(
        new Invalid("Choose an available model and reasoning effort for this provider profile."),
      );

    // Older clients display a worker with their selection. Keep that hint only if the owner can use it.
    return eligible.some((model) => model.workerId === input.workerId) ? input.workerId : null;
  });
}

function writeSettings(sql: SqlClient.SqlClient, owner: string, input: SettingsInput) {
  const conflict = new SettingsConflict("Reflection settings changed. Reload them and try again.");

  return sql.withTransaction(
    Effect.gen(function* () {
      const [old] = yield* settingsRows(sql, owner, true);

      if (input.revision !== (old?.revision ?? 0)) return yield* Effect.fail(conflict);

      const unaware =
        (input.reviewNotes === undefined && old?.review_notes) ||
        (input.reviewThreadHistory === undefined && old?.review_thread_history);

      if (unaware && !sameModel(input, old))
        return yield* Effect.fail(new Invalid("Update the app to change the model for note reviews."));

      if (input.reviewNotes && !isSqlite(sql))
        return yield* Effect.fail(new Invalid("Update the gateway to review notes."));
      const reviewNotes = input.reviewNotes ?? Boolean(old?.review_notes);
      const history = reviewNotes && (input.reviewThreadHistory ?? Boolean(old?.review_thread_history));
      const workerHint = yield* validateSelection(sql, owner, { ...input, reviewNotes }, old);
      const { enabled, intervalMinutes, projectIds, provider, profileId, model, effort, revision } = input;

      const [row] = yield* sql<{ owner_user_id: string }>`
        INSERT INTO memory_reflection_settings AS s
          (owner_user_id,enabled,interval_minutes,project_ids,worker_id,provider,profile_id,model,effort,revision,next_run_at)
        VALUES (${owner},${enabled},${intervalMinutes},${arrayParam(sql, projectIds, "uuid")},${workerHint},
          ${provider},${profileId},${model},${effort},1,CASE WHEN ${enabled} THEN ${wallTime(sql)} END)
        ON CONFLICT (owner_user_id) DO UPDATE SET enabled=excluded.enabled,interval_minutes=excluded.interval_minutes,
          project_ids=excluded.project_ids,worker_id=excluded.worker_id,provider=excluded.provider,
          profile_id=excluded.profile_id,model=excluded.model,effort=excluded.effort,revision=s.revision+1,
          next_run_at=CASE
            WHEN NOT excluded.enabled THEN NULL
            WHEN NOT s.enabled THEN ${wallTime(sql)}
            WHEN excluded.interval_minutes<>s.interval_minutes THEN ${isSqlite(sql) ? sql`canopy_timestamp_add(${wallTime(sql)}, excluded.interval_minutes*60000)` : sql`clock_timestamp()+make_interval(mins=>excluded.interval_minutes)`}
            ELSE s.next_run_at
          END
        WHERE s.revision=${revision}
        RETURNING owner_user_id`;

      if (!row) return yield* Effect.fail(conflict);

      if (isSqlite(sql) && (reviewNotes || old?.review_notes)) {
        yield* sql`INSERT INTO memory_note_reviews AS r(owner_user_id,enabled,thread_history,next_run_at)
          VALUES(${owner},${reviewNotes},${history},${wallTime(sql)})
          ON CONFLICT(owner_user_id) DO UPDATE SET enabled=excluded.enabled,thread_history=excluded.thread_history,next_run_at=CASE
            WHEN r.state IN ('running','unavailable') THEN NULL
            WHEN (NOT r.enabled AND excluded.enabled) OR (NOT r.thread_history AND excluded.thread_history) THEN excluded.next_run_at
            WHEN ${intervalMinutes}<>${old?.interval_minutes ?? intervalMinutes} THEN canopy_timestamp_add(${wallTime(sql)},${intervalMinutes * 60_000})
            ELSE r.next_run_at END`;

        if (!history && old?.review_thread_history)
          yield* sql`DELETE FROM memory_note_suggestions WHERE owner_user_id=${owner} AND history_turn_id IS NOT NULL AND NOT dismissed`;
      }

      return settingsMessage((yield* settingsRows(sql, owner))[0]);
    }),
  );
}

function reflectionUsage(sql: SqlClient.SqlClient, owner: string) {
  const noteRuns = isSqlite(sql)
    ? sql`UNION ALL SELECT id,owner_user_id,created_at FROM memory_note_review_runs`
    : sql``;

  return sql<{
    attempts: number;
    input_tokens: bigint;
    output_tokens: bigint;
    reported_cost: number | null;
  }>`
    SELECT CAST(count(DISTINCT r.id) AS integer) AS attempts,
      CAST(coalesce(sum(CAST(c.totals->>'inputTokens' AS bigint)),0) AS text) AS input_tokens,
      CAST(coalesce(sum(CAST(c.totals->>'outputTokens' AS bigint)),0) AS text) AS output_tokens,
      sum(coalesce(CAST(c.totals->>'reportedCostUsd' AS double precision),0)) FILTER (
        WHERE CAST(c.totals->>'reports' AS bigint) > coalesce(CAST(c.totals->>'unknownCostReports' AS bigint),0)
      ) AS reported_cost
    FROM (SELECT id,owner_user_id,created_at FROM memory_reflection_runs ${noteRuns}) r LEFT JOIN usage_counters c
      ON c.owner_user_id=r.owner_user_id AND c.subject_id='generation:' || CAST(r.id AS text)
    WHERE r.owner_user_id=${owner} AND r.created_at>=${secondsFromNow(sql, -2592000)}`.pipe(
    Effect.map(([row]) =>
      create(ui.MemoryReflectionUsageSchema, {
        attempts: row?.attempts ?? 0,
        inputTokens: BigInt(row?.input_tokens ?? 0),
        outputTokens: BigInt(row?.output_tokens ?? 0),
        reportedCostUsd: row?.reported_cost ?? undefined,
      }),
    ),
  );
}

async function reflectionGuard<A>(run: () => Promise<A>): Promise<A> {
  try {
    return await run();
  } catch (cause) {
    const error = unwrap(cause);

    if (error instanceof Invalid) throw new ConnectError(error.message, Code.InvalidArgument);

    if (error instanceof NotFound) throw new ConnectError(error.message, Code.NotFound);

    if (error instanceof SettingsConflict) throw new ConnectError(error.message, Code.FailedPrecondition);

    // Keep private rules and bound SQL parameters out of RPC errors and logs.
    throw new ConnectError("Could not access Habits. Try again.", Code.Internal);
  }
}

export function reflectionHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  "getMemoryHabits" | "updateMemoryReflection" | "resolveMemoryHabit" | "resolveMemoryNoteSuggestion"
> {
  const { userId } = core[coreState].options;
  const { actions } = core[coreState];

  return {
    getMemoryHabits: () =>
      reflectionGuard(() =>
        actions.run(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const [settings] = yield* settingsRows(sql, userId);
            const projects = yield* projectsFor(sql, userId);
            const models = yield* reflectionModels(sql, userId);
            const suggestions = yield* suggestionsFor(sql, userId);
            const usage = yield* reflectionUsage(sql, userId);
            const notes = yield* noteReviewSnapshot(sql, userId);

            return create(ui.MemoryHabitsSnapshotSchema, {
              settings: settingsMessage(settings),
              automaticWorkerSelection: true,
              projects: [...projects],
              models,
              suggestions: [...suggestions],
              usage,
              ...notes,
            });
          }),
        ),
      ),
    updateMemoryReflection: (request) =>
      reflectionGuard(async () => {
        const input = checkedSettings(request.settings);
        const updated = await actions.run(SqlClient.SqlClient.use((sql) => writeSettings(sql, userId, input)));

        const cancel = () => {
          core.feeds.habitsChanged();
          // The saved revision fences stale results even if the worker misses cancellation.
          void cancelReflection(core).catch(
            coreBackgroundFailure(core, "Could not check cancellation of memory reflection"),
          );
        };

        if (!actions.defer(cancel)) cancel();

        return updated;
      }),
    resolveMemoryNoteSuggestion: (request) =>
      reflectionGuard(async () => {
        const resolved = await actions.run(
          SqlClient.SqlClient.use((sql) => resolveNoteSuggestion(sql, userId, request)),
        );

        const refresh = () => core.feeds.habitsChanged();

        if (!actions.defer(refresh)) refresh();

        return resolved;
      }),
    resolveMemoryHabit: (request) =>
      reflectionGuard(async () => {
        const resolved = await actions.run(SqlClient.SqlClient.use((sql) => resolveHabit(sql, userId, request)));
        const refresh = () => core.feeds.habitsChanged();

        if (!actions.defer(refresh)) refresh();

        return resolved;
      }),
  };
}
