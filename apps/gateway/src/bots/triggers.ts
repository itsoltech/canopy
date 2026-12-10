import { jsonRows, databaseNow, secondsFromNow } from "./storage.ts";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { bots } from "@canopy/contracts";
import {
  currentTriggerDescription,
  describeTrigger,
  FilterProblem,
  parseTriggerFilter,
  TRIGGER_BATCH_SECONDS,
  type TriggerFilter,
} from "@canopy/domain/bot-triggers";
import type { JsonValue } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { Invalid, NotFound } from "../store/store.ts";
import { lockedOwnerModule, moduleDisabledMessage } from "../store/module-access.ts";
import { nextHop } from "./policy.ts";
import { stopRoutine } from "./routine-activity.ts";
import { checkTriggerScope, writeTriggerScopes } from "./trigger-scopes.ts";
import type { BotRow, BotTurn } from "./types.ts";
import { readBotProjectIds } from "./project-scope.ts";
import { removeTrigger } from "./trigger-removal.ts";

export const TRIGGER_LIMIT = 20;

export interface TriggerRow {
  id: string;
  bot_id: string;
  title: string;
  instructions: string;
  event: string;
  filter: TriggerFilter;
  schedule_text: string;
  revision: number;
  enabled: boolean;
  auto_paused: boolean;
  hops: number;
  created_at: Date;
  updated_at: Date;
  last_run_at: Date | null;
  last_outcome: string;
  run_count: number;
  matched_week?: number;
  runs_week?: number;
}

export interface TriggerInput {
  title?: string;
  instructions?: string;
  event?: string;
  filter?: JsonValue | TriggerFilter;
  enabled?: boolean;
}

type Fx<A> = Effect.Effect<A, SqlError.SqlError | Invalid | NotFound>;

interface Hooks {
  owned(user: string, botId: string, lock?: boolean): Fx<BotRow>;
  changed(botId: string): Fx<unknown>;
}

const at = (date: Date | null) => (date ? timestampFromDate(new Date(date)) : undefined);

function currentFilter({ scope, where, exclude_own }: TriggerFilter): TriggerFilter {
  return { scope, where, exclude_own, coalesce_seconds: TRIGGER_BATCH_SECONDS };
}

export const triggerView = (r: TriggerRow) =>
  create(bots.BotTriggerSchema, {
    id: r.id,
    botId: r.bot_id,
    title: r.title,
    instructions: r.instructions,
    event: r.event,
    filterJson: JSON.stringify(currentFilter(r.filter)),
    description: currentTriggerDescription(r.schedule_text, r.filter),
    revision: r.revision,
    enabled: Boolean(r.enabled),
    autoPaused: Boolean(r.auto_paused),
    createdAt: at(r.created_at),
    updatedAt: at(r.updated_at),
    lastRunAt: at(r.last_run_at),
    lastOutcome: r.last_outcome,
    runCount: r.run_count,
    matchedWeek: Number(r.matched_week ?? 0),
    runsWeek: Number(r.runs_week ?? 0),
  });

function text(value: string | undefined, name: string, limit: number) {
  const trimmed = value?.trim() ?? "";

  // oxlint-disable-next-line no-control-regex -- a title is one line of visible text
  if (!trimmed || trimmed.length > limit || (name === "title" && /[\x00-\x1f]/.test(trimmed)))
    throw new Invalid(`${name} is required (at most ${limit} characters${name === "title" ? ", one line" : ""})`);

  return trimmed;
}

/** Title, instructions and a filter that is valid for its event and lists only the owner's live resources. */
function checked(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  input: Required<Omit<TriggerInput, "enabled">>,
) {
  return Effect.gen(function* () {
    const parsed = yield* Effect.try({
      try: () => ({
        title: text(input.title, "title", 120),
        instructions: text(input.instructions, "instructions", 32_000),
        filter: parseTriggerFilter(input.event, input.filter),
      }),
      catch: (e) =>
        e instanceof Invalid ? e : new Invalid(e instanceof FilterProblem ? e.message : "invalid trigger filter"),
    });

    const scope = yield* readBotProjectIds(sql, owner, botId);
    const names = yield* checkTriggerScope(sql, owner, parsed.filter, scope);

    return { ...parsed, event: input.event, description: describeTrigger(input.event, parsed.filter, names) };
  });
}

const triggerFields = (
  sql: SqlClient.SqlClient,
) => sql`r.*, (SELECT CAST(coalesce(sum(matched), 0) AS INTEGER) FROM bot_trigger_batches x
    WHERE x.trigger_id = r.id AND (x.status = 'open' OR x.closed_at > ${secondsFromNow(sql, -7 * 86400)})) AS matched_week,
  (SELECT CAST(count(*) AS INTEGER) FROM bot_turns t WHERE t.routine_id = r.id AND t.created_at > ${secondsFromNow(sql, -7 * 86400)}) AS runs_week`;

function authorizeTriggerFilterChange(
  sql: SqlClient.SqlClient,
  id: string,
  old: TriggerRow,
  next: { event: string; filter: TriggerFilter },
) {
  if (
    next.event === old.event &&
    JSON.stringify(currentFilter(next.filter)) === JSON.stringify(currentFilter(old.filter))
  )
    return Effect.void;

  return sql`SELECT 1 FROM bot_tool_calls WHERE id=${id} AND tool->>'source'='platform'
    AND tool->>'name'='subscribe_thread'`.pipe(
    Effect.flatMap((rows) =>
      rows.length
        ? Effect.fail(
            new Invalid("A thread subscription follows one thread. Start a new subscription to follow another thread."),
          )
        : Effect.void,
    ),
  );
}

/** Bot-owned event triggers: `bot_routines` rows of kind 'trigger'. Lock order: bot -> trigger -> turn. */
export function triggerStore(sql: SqlClient.SqlClient, hooks: Hooks) {
  const rows = (botId: string) =>
    sql<TriggerRow>`SELECT ${triggerFields(sql)} FROM bot_routines r
      WHERE r.bot_id = ${botId} AND r.kind = 'trigger' AND r.deleted_at IS NULL ORDER BY r.created_at, r.id`.pipe(
      jsonRows(sql, "filter"),
    );

  const get = (botId: string, id: string) =>
    sql<TriggerRow>`SELECT ${triggerFields(sql)} FROM bot_routines r WHERE r.id = ${id}
      AND r.bot_id = ${botId} AND r.kind = 'trigger' AND r.deleted_at IS NULL`
      .pipe(jsonRows(sql, "filter"))
      .pipe(Effect.flatMap((r) => (r[0] ? Effect.succeed(r[0]) : Effect.fail(new NotFound("trigger not found")))));

  // Batches of an earlier revision never mix an old filter with new instructions.
  const dropBatches = (id: string, reason: string) =>
    sql`UPDATE bot_trigger_batches SET status = 'dropped', reason = ${reason}, closed_at = ${databaseNow(sql)}
      WHERE trigger_id = ${id} AND status = 'open'`;

  const update = (user: string, botId: string, id: string, patch: TriggerInput, revision?: number) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (patch.enabled && !(yield* lockedOwnerModule(sql, user, "bots")))
          return yield* Effect.fail(new Invalid(moduleDisabledMessage("bots")));
        yield* hooks.owned(user, botId, true);
        const old = yield* get(botId, id);

        if (revision !== undefined && revision !== old.revision)
          return yield* Effect.fail(new Invalid("The trigger changed meanwhile. Read it again and resend."));

        const enabled = patch.enabled ?? old.enabled;

        const input = {
          title: patch.title ?? old.title,
          instructions: patch.instructions ?? old.instructions,
          event: patch.event ?? old.event,
          filter: patch.filter ?? old.filter,
        };

        // Turning a trigger off always works, even after its resources are gone.
        const c =
          enabled || patch.filter !== undefined || patch.event !== undefined
            ? yield* checked(sql, user, botId, input)
            : yield* Effect.try({
                try: () => ({
                  title: text(input.title, "title", 120),
                  instructions: text(input.instructions, "instructions", 32_000),
                  event: input.event,
                  filter: currentFilter(old.filter),
                  description: currentTriggerDescription(old.schedule_text, old.filter),
                }),
                catch: (e) => (e instanceof Invalid ? e : new Invalid("invalid trigger")),
              });

        yield* authorizeTriggerFilterChange(sql, id, old, c);

        // Only an explicit request resumes a trigger, also after an automatic pause; other edits keep it paused.
        const resumed = patch.enabled === true && (!old.enabled || old.auto_paused);

        yield* sql`UPDATE bot_routines SET title = ${c.title}, instructions = ${c.instructions}, event = ${c.event},
          filter = ${JSON.stringify(c.filter)}, schedule_text = ${c.description}, enabled = ${enabled},
          auto_paused = auto_paused AND NOT ${resumed},
          revision = revision + 1, updated_at = ${databaseNow(sql)} WHERE id = ${id}`;
        yield* dropBatches(id, "Trigger changed");
        yield* writeTriggerScopes(sql, user, {
          id,
          event: c.event,
          filter: c.filter,
          live: enabled && (resumed || !old.auto_paused),
        });

        if (!enabled) yield* stopRoutine(sql, id);
        yield* hooks.changed(botId);

        return triggerView(yield* get(botId, id));
      }),
    );

  return {
    routineKind: (id: string) =>
      sql<{ kind: string }>`SELECT kind FROM bot_routines WHERE id = ${id}`.pipe(
        Effect.map((rows) => rows[0]?.kind ?? "routine"),
      ),
    triggers: (user: string, botId: string) =>
      Effect.gen(function* () {
        yield* hooks.owned(user, botId);

        return (yield* rows(botId)).map(triggerView);
      }),
    trigger: (user: string, botId: string, id: string) =>
      Effect.gen(function* () {
        yield* hooks.owned(user, botId);

        return triggerView(yield* get(botId, id));
      }),
    createTrigger: (user: string, turn: BotTurn, id: string, input: TriggerInput) =>
      Effect.gen(function* () {
        yield* hooks.owned(user, turn.bot_id, true);

        if ((yield* rows(turn.bot_id)).length >= TRIGGER_LIMIT)
          return yield* Effect.fail(new Invalid(`at most ${TRIGGER_LIMIT} event triggers per bot`));

        const c = yield* checked(sql, user, turn.bot_id, {
          title: input.title ?? "",
          instructions: input.instructions ?? "",
          event: input.event ?? "",
          filter: input.filter ?? null,
        });

        const hops = yield* Effect.try({
          try: () => nextHop(turn.hops),
          catch: (error) => (error instanceof Invalid ? error : new Invalid("Invalid message counter.")),
        });

        yield* sql`INSERT INTO bot_routines(id, bot_id, kind, title, instructions, cron, timezone, schedule_text,
            next_run_at, hops, event, filter)
          VALUES (${id}, ${turn.bot_id}, 'trigger', ${c.title}, ${c.instructions}, NULL, 'UTC',
            ${c.description}, NULL, ${hops}, ${c.event}, ${JSON.stringify(c.filter)})`;
        yield* writeTriggerScopes(sql, user, { id, event: c.event, filter: c.filter, live: true });
        yield* hooks.changed(turn.bot_id);

        return triggerView(yield* get(turn.bot_id, id));
      }),
    updateTrigger: update,
    deleteTrigger: (user: string, botId: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* hooks.owned(user, botId, true);
          yield* get(botId, id);
          yield* removeTrigger(sql, id, "Trigger deleted");
          yield* hooks.changed(botId);

          return { deleted: true };
        }),
      ),
  };
}
