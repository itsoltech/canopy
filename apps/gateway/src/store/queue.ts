import { checkoutReserved } from "./checkout-commands.ts";
import { bindTurnAttachments } from "./attachments.ts";
import { databaseNow, isSqlite, rowLock, uuidSet } from "./storage-sql.ts";
import { turnRows } from "./turn-record.ts";
import { Context, Effect, Layer } from "effect";
import { SqlClient, type SqlError } from "effect/sql";
import { steerRows } from "./steer-select.ts";
import type { SteerRow } from "./steers.ts";
import { Invalid, NotFound, type TurnRow } from "./store.ts";
import { lockedOwnerModule } from "./module-access.ts";
import { DISPATCHED, policyAdmission, PREPARED_SWITCH, queuePositions } from "./turn-select.ts";
import { queryFamily, queryMethods } from "../diagnostics/query-context.ts";

/**
 * The queue a user manages (docs/ui-api.md, "Kolejka"): queued turns waiting behind the running one.
 *
 * The queue's order is the turns' ordinal (GatewayStore.nextTurn starts the lowest). Every change here and the
 * scheduler's start of the head (`whileHead`) lock the thread row first, so they run one after another: a turn
 * the scheduler already started cannot be moved, edited or steered. An unsent start held by memory pressure
 * can still be removed. The scheduler starts only the head it read, with the input it read (`revision`).
 */

/** The turn already started or left the queue, or another device changed it first: the client has the news live. */
export class QueueConflict extends Error {
  override readonly name = "QueueConflict";

  static changed() {
    return new QueueConflict("this message was changed elsewhere; edit the new version");
  }
}

type Fx<A> = Effect.Effect<A, SqlError.SqlError | NotFound | Invalid | QueueConflict>;

type RemoveQueuedTurn = {
  turnId: string;
  ownerUserId: string;
  underMemoryPressure: (workerId: string) => boolean;
};

type LockedTurn = TurnRow & {
  revision: number;
  withdrawn: string | null;
  author_user_id: string | null;
  started: boolean;
};

const lockThread = (sql: SqlClient.SqlClient, threadId: string, ownerUserId: string) =>
  sql<{
    id: string;
  }>`SELECT id FROM threads WHERE id = ${threadId} AND owner_user_id = ${ownerUserId} AND deleted_at IS NULL AND archived_at IS NULL ${rowLock(sql)}`.pipe(
    Effect.flatMap((rows) => (rows[0] ? Effect.void : Effect.fail(new NotFound("thread not found")))),
  );

/** The turns with their sources (as GatewayStore.turnsOf), in the given order. */
const read = (sql: SqlClient.SqlClient, ids: readonly string[]) =>
  sql<TurnRow>`
    SELECT u.*, s.*, ${sql.literal(DISPATCHED)} AS dispatched, (SELECT bt.bot_id FROM bot_tool_calls bc JOIN bot_turns bt ON bt.id = bc.turn_id WHERE bc.id = u.bot_call_id) AS bot_id
      FROM turns u JOIN turn_sources s ON s.turn_id = u.id WHERE u.id IN (${uuidSet(sql, ids)})`.pipe(
    turnRows(sql),
    queryFamily("queue.read"),
    Effect.map((rows) => {
      const byId = new Map(rows.map((row) => [row.id, row]));

      return ids.flatMap((id) => byId.get(id.toLowerCase()) ?? []);
    }),
  );

const readOne = (sql: SqlClient.SqlClient, id: string) => read(sql, [id]).pipe(Effect.map((rows) => rows[0]!));

/** Locks the turn's thread, then the turn (only the owner's turns are found). */
const lockTurn = (sql: SqlClient.SqlClient, turnId: string, ownerUserId: string) =>
  Effect.gen(function* () {
    const owner = yield* sql<{ thread_id: string }>`
      SELECT u.thread_id FROM turns u JOIN threads t ON t.id = u.thread_id
       WHERE u.id = ${turnId} AND t.owner_user_id = ${ownerUserId}`;

    if (!owner[0]) return yield* Effect.fail(new NotFound("turn not found"));
    yield* lockThread(sql, owner[0].thread_id, ownerUserId);

    const rows = yield* sql<LockedTurn>`
      SELECT u.*, (${sql.literal(DISPATCHED)} OR ${sql.literal(PREPARED_SWITCH)}) AS started
      FROM turns u WHERE u.id = ${turnId} ${rowLock(sql)}`.pipe(turnRows(sql));

    return rows[0]!;
  });

const stillQueued = (turn: LockedTurn): Effect.Effect<void, QueueConflict> =>
  turn.status === "running" || (turn.status === "queued" && turn.started)
    ? Effect.fail(new QueueConflict("this message already started running"))
    : turn.status !== "queued"
      ? Effect.fail(
          new QueueConflict(
            turn.withdrawn
              ? "this message is no longer in the queue"
              : `this message is no longer queued (${turn.status})`,
          ),
        )
      : Effect.void;

/** A queued message of the user (agents' and schedules' turns are only reordered). */
const lockUserMessage = (sql: SqlClient.SqlClient, turnId: string, ownerUserId: string) =>
  Effect.gen(function* () {
    const turn = yield* lockTurn(sql, turnId, ownerUserId);
    yield* stillQueued(turn);

    if (turn.trigger !== "user")
      return yield* Effect.fail(new Invalid("only your own messages can be changed in the queue"));

    return turn;
  });

/** The thread lock also guards marking a StartTurn delivered. A sent command may have run before its ACK. */
const cancelUnsentStart = (
  sql: SqlClient.SqlClient,
  turn: LockedTurn,
  underMemoryPressure: (workerId: string) => boolean,
) =>
  Effect.gen(function* () {
    if (turn.status !== "queued" || !turn.started || turn.provider_switch || turn.trigger !== "user") return false;

    const [start] = yield* sql<{ id: string; worker_id: string }>`SELECT id, worker_id FROM worker_commands
      WHERE turn_id = ${turn.id} AND kind = 'startTurn' AND status = 'pending'`;

    if (!start || !underMemoryPressure(start.worker_id)) return false;

    const expired = yield* sql`UPDATE worker_commands SET status='expired', completed_at=${databaseNow(sql)}
      WHERE id=${start.id} AND status='pending' RETURNING id`;

    return expired.length > 0;
  });

const removeQueuedTurn = (sql: SqlClient.SqlClient, { turnId, ownerUserId, underMemoryPressure }: RemoveQueuedTurn) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const turn = yield* lockTurn(sql, turnId, ownerUserId);
      const expiredStart = yield* cancelUnsentStart(sql, turn, underMemoryPressure);

      if (!expiredStart) yield* stillQueued(turn);

      if (turn.trigger !== "user")
        return yield* Effect.fail(new Invalid("only your own messages can be changed in the queue"));
      yield* sql`UPDATE turns SET status = 'cancelled', withdrawn = 'deleted', completed_at = ${databaseNow(sql)} WHERE id = ${turnId}`;

      return { row: yield* readOne(sql, turnId), expiredStart };
    }),
  );

const steerQueuedMessage = (sql: SqlClient.SqlClient, turnId: string, ownerUserId: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const turn = yield* lockUserMessage(sql, turnId, ownerUserId);

      if (turn.provider_switch || turn.input.providerSelection)
        return yield* Effect.fail(new QueueConflict("A provider change starts in its own turn."));

      const running = yield* sql<{ id: string; worker_id: string | null; sandbox: boolean }>`
        SELECT u.id, t.worker_id, (t.settings->>'sandboxProfile' IS NOT NULL) AS sandbox FROM turns u JOIN threads t ON t.id = u.thread_id
         WHERE u.thread_id = ${turn.thread_id} AND u.status = 'running'`;

      if (running[0]?.sandbox)
        return yield* Effect.fail(
          new QueueConflict("Messages for a thread with a sandbox profile run in its next turn."),
        );

      if (!running[0]?.worker_id)
        return yield* Effect.fail(new QueueConflict("no turn is running; the message stays in the queue"));
      const id = Bun.randomUUIDv7();
      yield* sql`
        INSERT INTO turn_steers (id, thread_id, turn_id, input, author_user_id, model, effort, service_tier, permission_mode, from_turn_id)
        VALUES (${id}, ${turn.thread_id}, ${running[0].id}, ${JSON.stringify(turn.input)},
                ${turn.author_user_id}, ${turn.model ?? ""}, ${turn.effort ?? ""}, ${turn.service_tier ?? ""}, ${turn.permission_mode ?? ""}, ${turn.id})`;
      yield* sql`UPDATE turns SET status = 'cancelled', withdrawn = 'steered', completed_at = ${databaseNow(sql)} WHERE id = ${turnId}`;
      const steer = (yield* sql<SteerRow>`SELECT * FROM turn_steers WHERE id = ${id}`.pipe(steerRows(sql)))[0]!;

      return {
        steer,
        turn: yield* readOne(sql, turnId),
      };
    }),
  );

export class QueueStore extends Context.Service<
  QueueStore,
  {
    /**
     * The listed queued turns take, in the listed order, the places (ordinals) they hold together; turns of the
     * queue the client does not know yet keep theirs. Returns the listed turns in their new order.
     */
    reorder(input: { threadId: string; ownerUserId: string; turnIds: readonly string[] }): Fx<TurnRow[]>;
    /** A user's queued message as the scheduler would read it now (no lock; `edit` checks the revision). */
    queued(input: { turnId: string; ownerUserId: string }): Fx<TurnRow>;
    /**
     * A user's queued message gets a new input (composed by the caller like a sent message: its attachments note,
     * its mentions) and optional new overrides; `expectedRevision` as read.
     */
    edit(input: {
      turnId: string;
      ownerUserId: string;
      input: TurnRow["input"];
      expectedRevision: number;
      choices?: { model: string; effort: string; serviceTier: string; permissionMode: string };
    }): Fx<TurnRow>;
    /** A user's queued message leaves the queue (cancelled, withdrawn = deleted). */
    remove(input: RemoveQueuedTurn): Fx<{ row: TurnRow; expiredStart: boolean }>;
    /** Undoes `remove`: back in the queue at its place. */
    restore(input: { turnId: string; ownerUserId: string }): Fx<TurnRow>;
    /**
     * A user's queued message becomes a steer into the running turn (pending; the caller sends SteerTurn) and
     * leaves the queue (withdrawn = steered) in one transaction. SteerStore.queue brings the turn back when the
     * steer cannot join. Without a running turn it stays queued (QueueConflict).
     */
    steer(input: { turnId: string; ownerUserId: string }): Fx<{ steer: SteerRow; turn: TurnRow }>;
    /**
     * Runs `start` (record the settings, put StartTurn in the outbox) only while the turn is still the queue's
     * head with the revision the scheduler read; else nothing (undefined) and the scheduler reads the queue again.
     */
    whileHead<A, E, R>(
      input: { ownerUserId: string; threadId: string; turnId: string; revision: number },
      start: Effect.Effect<A, E, R>,
    ): Effect.Effect<A | undefined, E | SqlError.SqlError, R>;
  }
>()("canopy/gateway/QueueStore") {
  static readonly layer = Layer.effect(
    QueueStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const store: QueueStore["Service"] = {
        reorder: ({ threadId, ownerUserId, turnIds }) =>
          sql.withTransaction(
            Effect.gen(function* () {
              if (new Set(turnIds.map((id) => id.toLowerCase())).size !== turnIds.length)
                return yield* Effect.fail(new Invalid("a turn is listed twice"));
              yield* lockThread(sql, threadId, ownerUserId);

              if (turnIds.length === 0) return [];
              const ids = uuidSet(sql, turnIds);

              const rows = yield* sql<LockedTurn>`
                SELECT u.*, (${sql.literal(DISPATCHED)} OR ${sql.literal(PREPARED_SWITCH)}) AS started FROM turns u
                WHERE u.thread_id = ${threadId} AND u.id IN (${ids}) ${rowLock(sql)}`;

              if (rows.length !== turnIds.length) return yield* Effect.fail(new NotFound("turn not found"));

              for (const row of rows) yield* stillQueued(row);
              const movable = rows.filter((row) => row.resume_reason !== "provider_quota");
              const movableIds = new Set(movable.map((row) => row.id));
              const ordered = turnIds.filter((id) => movableIds.has(id.toLowerCase()));
              const slots = movable.map((r) => r.ordinal).sort((a, b) => a - b);

              if (ordered.length === 0) return yield* read(sql, turnIds);
              const movedIds = uuidSet(sql, ordered);
              // (thread_id, ordinal) is unique per statement: step aside first, then take the new places.
              yield* sql`UPDATE turns SET ordinal = -ordinal WHERE thread_id=${threadId} AND id IN (${movedIds})`;

              const positions = queuePositions(sql, ordered, slots);

              yield* sql`UPDATE turns AS u SET ordinal = v.ordinal FROM (${positions}) v
                WHERE u.thread_id=${threadId} AND u.id = v.id`;

              return yield* read(sql, turnIds);
            }),
          ),

        queued: ({ turnId, ownerUserId }) =>
          sql<TurnRow>`
            SELECT u.* FROM turns u JOIN threads t ON t.id = u.thread_id
             WHERE u.id = ${turnId} AND t.owner_user_id = ${ownerUserId}`.pipe(
            turnRows(sql),
            queryFamily("queue.read"),
            Effect.flatMap((rows) => (rows[0] ? Effect.succeed(rows[0]) : Effect.fail(new NotFound("turn not found")))),
          ),

        edit: ({ turnId, ownerUserId, input, expectedRevision, choices }) =>
          sql.withTransaction(
            Effect.gen(function* () {
              const turn = yield* lockUserMessage(sql, turnId, ownerUserId);

              if (
                input.shellCommand !== undefined &&
                (yield* sql`
                SELECT id FROM threads WHERE id=${turn.thread_id} AND settings->>'sandboxProfile' IS NOT NULL`).length
              )
                return yield* Effect.fail(
                  new Invalid("Composer shell commands are unavailable with a sandbox profile."),
                );

              if (turn.revision !== expectedRevision) return yield* Effect.fail(QueueConflict.changed());
              const attachments = input.attachments ?? [];
              const kept = new Set((turn.input.attachments ?? []).map((file) => file.id));
              yield* bindTurnAttachments(
                sql,
                ownerUserId,
                turn.thread_id,
                turnId,
                attachments.filter((file) => !kept.has(file.id)),
              );
              const carries = attachments.length > 0 || (input.quotes ?? []).length > 0;

              if (!(input.message ?? input.text ?? "").trim() && !carries)
                return yield* Effect.fail(new Invalid("message is empty"));

              const next = {
                ...input,
                ...(turn.input.policyResumeOf && input.humanAuthored && { policyResumeOf: turn.input.policyResumeOf }),
                ...(turn.input.providerSelection && { providerSelection: turn.input.providerSelection }),
              };

              yield* sql`UPDATE turns SET input = ${JSON.stringify(next)}, revision = revision + 1,
                model = coalesce(${choices?.model ?? null}, model), effort = coalesce(${choices?.effort ?? null}, effort),
                service_tier = coalesce(${choices?.serviceTier ?? null}, service_tier),
                permission_mode = coalesce(${choices?.permissionMode ?? null}, permission_mode)
                WHERE id = ${turnId}`;

              return yield* readOne(sql, turnId);
            }),
          ),

        remove: (input) => removeQueuedTurn(sql, input),

        restore: ({ turnId, ownerUserId }) =>
          sql.withTransaction(
            Effect.gen(function* () {
              const turn = yield* lockTurn(sql, turnId, ownerUserId);

              if (turn.status === "queued" && !turn.withdrawn) return yield* readOne(sql, turnId); // restored already

              if (turn.withdrawn !== "deleted")
                return yield* Effect.fail(new QueueConflict("this message was not deleted from the queue"));
              yield* sql`UPDATE turns SET status = 'queued', withdrawn = NULL, completed_at = NULL WHERE id = ${turnId}`;

              return yield* readOne(sql, turnId);
            }),
          ),

        steer: ({ turnId, ownerUserId }) => steerQueuedMessage(sql, turnId, ownerUserId),

        whileHead: ({ ownerUserId, threadId, turnId, revision }, start) =>
          sql.withTransaction(
            Effect.gen(function* () {
              if (!(yield* lockedOwnerModule(sql, ownerUserId, "threads"))) return undefined;

              const owned =
                yield* sql`SELECT id FROM threads WHERE id = ${threadId} AND owner_user_id = ${ownerUserId} ${rowLock(sql)}`;

              if (!owned.length) return undefined;

              const head = yield* sql<{ id: string }>`SELECT u.id FROM turns u JOIN threads t ON t.id=u.thread_id
                  WHERE ${policyAdmission(sql)} AND u.thread_id = ${threadId} AND u.id = ${turnId} AND u.status = 'queued' AND u.revision = ${revision} AND NOT ${sql.literal(DISPATCHED)}
                    AND t.rewind_pending_id IS NULL AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.transfer_pending_id IS NULL
                    AND NOT ${checkoutReserved(sql, sql`t.worker_id`, sql`t.cwd`)}
                    AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = u.thread_id
                      AND c.kind = 'unloadThread' AND c.status IN ('pending', 'delivered'))
                    AND NOT EXISTS (SELECT 1 FROM turns r WHERE r.thread_id = u.thread_id AND r.status = 'running')
                    AND NOT EXISTS (SELECT 1 FROM turns other WHERE other.thread_id=u.thread_id AND other.id<>u.id
                      AND other.status='queued' AND EXISTS (SELECT 1 FROM worker_commands c WHERE c.turn_id=other.id
                        AND (c.status IN ('pending','delivered') OR c.status='completed')))
                    AND (${sql.literal(PREPARED_SWITCH)} OR NOT EXISTS (SELECT 1 FROM turns q WHERE q.thread_id = u.thread_id AND q.status = 'queued' AND q.ordinal < u.ordinal AND q.rewind_id IS NULL
                      ${isSqlite(sql) ? sql`AND (t.policy_paused_turn_id IS NULL OR q.input->>'policyResumeOf'=t.policy_paused_turn_id)` : sql``}))`;

              if (!head[0]) return undefined;

              return yield* start;
            }),
          ),
      };

      return QueueStore.of(queryMethods("turns.store", store));
    }),
  );
}
