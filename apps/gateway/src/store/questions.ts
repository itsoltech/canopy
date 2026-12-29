import { questionDeliveryInput } from "./question-attachments.ts";
import { mentionsFromJson } from "./mentions.ts";
import { inputAttachment } from "./attachments.ts";
import { delegationStopped } from "./delegation-stop.ts";
import { interactionRows } from "./interaction-record.ts";
import { admitBrowserHandoff, browserHandoffInput, browserHandoffResult, isBrowserHandoff } from "./browser-handoff.ts";
import { insertTurn } from "./turn-record.ts";
import { databaseNow, rowLock, secondsFromNow } from "./storage-sql.ts";
import { lockedOwnerModule, ownerModule } from "./module-access.ts";
import { create, toBinary, type JsonValue } from "@bufbuild/protobuf";
import { CommandSchema, type ui } from "@canopy/contracts";
import { questionResult, type AgentBusArgs, type JsonValue as Json, type UserQuestion } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { Invalid, NotFound } from "./errors.ts";
import type { InteractionRow, TurnRow } from "./rows.ts";
import { toInteraction } from "./ui-mappers.ts";
import type { SteerRow } from "./steers.ts";
import type { CallSource } from "./agent-bus.ts";
import { writeInteractionTimeline } from "./interaction-timeline.ts";
import { isJsonArray, isJsonObject } from "@canopy/domain/json";

type Fx<A> = Effect.Effect<A, SqlError.SqlError | NotFound | Invalid>;

export const QUESTION_TIMEOUT_MS = 120_000;

export interface QuestionDelivery {
  threadId: string;
  turn?: TurnRow;
  steerId?: string;
}

export interface QuestionStore {
  askUser(source: CallSource, args: AgentBusArgs["ask_user"], hops: number, abandoned?: boolean): Fx<ui.Interaction>;
  getAnswers(source: CallSource, id: string, consume: boolean): Fx<JsonValue>;
  deliverAnswers(owner: string): Fx<QuestionDelivery[]>;
}

/** The question set of a question interaction (question_call_id set); none for other requests. */
export function storedQuestions(request: Json): readonly UserQuestion[] {
  const questions = isJsonObject(request) ? request["questions"] : undefined;

  // SAFETY: both writers of platform question rows provide a typed list of UserQuestions.
  return isJsonArray(questions) ? (questions as readonly UserQuestion[]) : [];
}

/** Called under the thread lock by ask_user and by ingestion of a provider's question set. */
export function insertQuestionSet(
  sql: SqlClient.SqlClient,
  source: CallSource,
  args: AgentBusArgs["ask_user"],
  admission: { route: string; hops: number; expired?: boolean; expiresAt?: Date | null },
) {
  return Effect.gen(function* () {
    const status = admission.expired ? "expired" : "pending";
    const request = JSON.stringify(args);

    const result = args.browser_handoff
      ? browserHandoffResult({ id: source.callId, status, response: null })
      : questionResult(source.callId, status, null, args.wait);

    yield* sql`
      INSERT INTO agent_bus_calls(id, source_thread_id, source_turn_id, source_item_id, tool, arguments, status, result, completed_at, hops, target_thread_id)
      VALUES (${source.callId}, ${source.threadId}, ${source.turnId}, ${source.itemId}, 'ask_user', ${request},
              'completed', ${JSON.stringify(result)}, ${databaseNow(sql)}, ${admission.hops}, ${source.threadId})`;

    const [row] = yield* sql<InteractionRow>`
      INSERT INTO interaction_requests(id, thread_id, turn_id, item_id, kind, tool_name, request, routed_to, question_call_id, question_wait, status, answered_at, expires_at)
      VALUES (${source.callId}, ${source.threadId}, ${source.turnId}, ${source.itemId}, 'question', 'ask_user',
              ${request}, ${admission.route}, ${source.callId}, ${args.wait},
              ${status}, CASE WHEN ${status === "expired"} THEN ${databaseNow(sql)} END, ${admission.expiresAt ?? null}) RETURNING *`.pipe(
      interactionRows(sql),
    );

    return row!;
  });
}

function askingTurn(sql: SqlClient.SqlClient, source: CallSource) {
  return sql<{ id: string; hops: number; status: string }>`
    SELECT id, hops, status FROM turns WHERE id = ${source.turnId || null}
      AND thread_id = ${source.threadId} AND NOT ${delegationStopped(sql, sql`turns.thread_id`, sql`turns.id`)}`;
}

function askUser(
  sql: SqlClient.SqlClient,
  source: CallSource,
  args: AgentBusArgs["ask_user"],
  hops: number,
  abandoned = false,
): Fx<ui.Interaction> {
  return sql.withTransaction(
    Effect.gen(function* () {
      const threads = yield* sql<{
        interaction_route: string;
      }>`SELECT interaction_route FROM threads WHERE id = ${source.threadId} AND deleted_at IS NULL AND archived_at IS NULL ${rowLock(sql)}`;

      if (!threads[0]) return yield* Effect.fail(new NotFound("thread not found"));

      const existing =
        yield* sql<InteractionRow>`SELECT * FROM interaction_requests WHERE question_call_id = ${source.callId}
          AND thread_id=${source.threadId}`.pipe(interactionRows(sql));

      if (existing[0]) {
        if (abandoned && existing[0].question_wait && existing[0].status === "pending") {
          const expired = yield* sql<InteractionRow>`UPDATE interaction_requests
                SET status = 'expired', answered_at = ${databaseNow(sql)} WHERE id = ${existing[0].id} RETURNING *`.pipe(
            interactionRows(sql),
          );

          yield* writeInteractionTimeline(sql, expired[0]!);

          return toInteraction(expired[0]!);
        }

        return toInteraction(existing[0]);
      }

      const turn = yield* askingTurn(sql, source);

      if (!turn[0]) return yield* Effect.fail(new Invalid("ask_user requires a turn"));

      if (args.browser_handoff) yield* admitBrowserHandoff(sql, source.threadId, args);

      const expired =
        abandoned || (args.wait && ["completed", "interrupted", "failed", "cancelled"].includes(turn[0].status));

      const expiresAt = args.wait
        ? new Date(Math.min(Date.now() + QUESTION_TIMEOUT_MS, source.expiresAt?.getTime() ?? Infinity))
        : null;

      const row = yield* insertQuestionSet(sql, source, args, {
        route: args.browser_handoff ? "human" : threads[0].interaction_route,
        hops: abandoned ? turn[0].hops + 1 : hops,
        expired,
        expiresAt,
      });

      yield* writeInteractionTimeline(sql, row);

      return toInteraction(row);
    }),
  );
}

export function questionStore(sql: SqlClient.SqlClient): QuestionStore {
  return {
    askUser: (source, args, hops, abandoned) => askUser(sql, source, args, hops, abandoned),
    getAnswers: (source, id, consume) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT id FROM threads WHERE id = ${source.threadId} ${rowLock(sql)}`;

          const rows =
            yield* sql<InteractionRow>`SELECT * FROM interaction_requests WHERE id = ${id} AND thread_id = ${source.threadId} AND question_call_id IS NOT NULL ${rowLock(sql)}`.pipe(
              interactionRows(sql),
            );

          const row = rows[0];

          if (!row) return yield* Effect.fail(new NotFound("question set not found in this thread"));

          if (isBrowserHandoff(row)) return { ...browserHandoffResult(row), waiting: false };

          const result = questionResult(row.id, row.status, row.response, row.question_wait === true);

          const alive =
            yield* sql`SELECT id FROM turns WHERE id = ${source.turnId || null} AND thread_id = ${source.threadId} AND status = 'running'`;

          if (consume && row.question_wait && row.answer_delivery === "pending") {
            // A process killed while waiting must not consume the answer on behalf of the resumed agent.
            if (alive[0]) {
              yield* sql`UPDATE interaction_requests SET answer_delivery = 'consumed' WHERE id = ${id}`;
              yield* sql`UPDATE agent_bus_calls SET result = ${JSON.stringify(result)} WHERE id = ${row.question_call_id!}`;
            }
          }

          return row.status === "pending"
            ? {
                ...result,
                waiting: alive.length > 0,
                ...(row.expires_at && { expires_at: new Date(row.expires_at).toISOString() }),
              }
            : result;
        }),
      ),

    deliverAnswers: (owner) =>
      Effect.gen(function* () {
        // No transport acknowledgement exists for a tool result. A crashed sync turn may have died
        // after DB consumption and before receiving it; redeliver on interruption/failure as well.
        const due = yield* sql<{ id: string; thread_id: string }>`
        SELECT q.id, q.thread_id FROM interaction_requests q JOIN threads t ON t.id=q.thread_id LEFT JOIN turns u ON u.id = q.turn_id
        WHERE t.owner_user_id=${owner} AND ${ownerModule(sql, owner, "threads")} AND (q.answer_delivery = 'pending' OR (q.answer_delivery = 'consumed' AND u.status IN ('interrupted', 'failed'))) ORDER BY q.created_at`;

        const delivered: QuestionDelivery[] = [];

        for (const candidate of due) {
          const delivery = yield* sql.withTransaction(
            Effect.gen(function* () {
              if (!(yield* lockedOwnerModule(sql, owner, "threads"))) return undefined;

              const threads = yield* sql<{
                archived_at: Date | null;
                deleted_at: Date | null;
                worker_id: string | null;
                sandbox: boolean;
              }>`SELECT archived_at,deleted_at,worker_id,(settings->>'sandboxProfile' IS NOT NULL) AS sandbox FROM threads WHERE id = ${candidate.thread_id} ${rowLock(sql)}`;

              const rows = yield* sql<InteractionRow & { hops: number; asking_status: string }>`
            SELECT q.*, c.hops, u.status AS asking_status FROM interaction_requests q
              JOIN agent_bus_calls c ON c.id = q.question_call_id LEFT JOIN turns u ON u.id = q.turn_id
             WHERE q.id = ${candidate.id} AND (q.answer_delivery = 'pending' OR
               (q.answer_delivery = 'consumed' AND u.status IN ('interrupted', 'failed'))) ${rowLock(sql, sql`FOR UPDATE OF q`)}`.pipe(
                interactionRows(sql),
              );

              const row = rows[0];

              if (!row) return undefined;

              if (!threads[0] || threads[0].archived_at || threads[0].deleted_at) {
                yield* sql`UPDATE interaction_requests SET answer_delivery = 'cancelled' WHERE id = ${row.id}`;

                return undefined;
              }

              // The active sync tool receives the answer itself. If its turn ends without consuming it,
              // onTurnFinished / restart reconciliation / the sweep delivers it here as a new turn.
              if (row.question_wait && row.asking_status === "running") return undefined;

              const questions = storedQuestions(row.request);

              const input: SteerRow["input"] = isBrowserHandoff(row)
                ? browserHandoffInput(row, questions[0]!.question)
                : questionDeliveryInput(row, questions);

              // A refused or dropped steer carries this same input into its fallback turn.
              if (row.response?.answerModels) input.answerModels = row.response.answerModels;

              const running = yield* sql<{
                id: string;
              }>`SELECT id FROM turns WHERE thread_id = ${row.thread_id} AND status = 'running' LIMIT 1`;

              if (!row.question_wait && running[0] && threads[0].worker_id && !threads[0].sandbox) {
                const steerId = Bun.randomUUIDv7();
                yield* sql`INSERT INTO turn_steers(id, thread_id, turn_id, input, agent_call_id, hops)
              VALUES (${steerId}, ${row.thread_id}, ${running[0].id}, ${JSON.stringify(input)}, ${row.question_call_id!}, ${row.hops})`;

                // Steer and command are one durable outbox write; a crash before dispatch cannot lose either.
                const command = create(CommandSchema, {
                  commandId: steerId,
                  kind: {
                    case: "steerTurn",
                    value: {
                      threadId: row.thread_id,
                      turnId: running[0].id,
                      inputId: steerId,
                      input: {
                        text: input.text,
                        attachments: (input.attachments ?? []).map(inputAttachment),
                        mentions: mentionsFromJson(input.delivered),
                      },
                    },
                  },
                });

                yield* sql`INSERT INTO worker_commands(id, worker_id, thread_id, kind, payload, expires_at, delivered_epoch)
              VALUES (${steerId}, ${threads[0].worker_id}, ${row.thread_id}, 'steerTurn', ${toBinary(CommandSchema, command)}, ${secondsFromNow(sql, 86400)}, 0)`;
                yield* sql`UPDATE interaction_requests SET answer_delivery = 'delivered', answer_steer_id = ${steerId} WHERE id = ${row.id}`;

                return { threadId: row.thread_id, steerId };
              }

              const turns = yield* insertTurn(
                sql,
                sql`
            INSERT INTO turns(id, thread_id, ordinal, trigger, agent_call_id, hops, input)
            SELECT ${Bun.randomUUIDv7()}, ${row.thread_id}, coalesce(max(ordinal), 0) + 1, 'agent_bus', ${row.question_call_id!}, ${row.hops}, ${JSON.stringify(input)}
              FROM turns WHERE thread_id = ${row.thread_id}`,
              );

              yield* sql`UPDATE agent_bus_calls SET target_turn_id = ${turns[0]!.id} WHERE id = ${row.question_call_id!}`;
              yield* sql`UPDATE interaction_requests SET answer_delivery = 'delivered', answer_turn_id = ${turns[0]!.id} WHERE id = ${row.id}`;

              return { threadId: row.thread_id, turn: turns[0]! };
            }),
          );

          if (delivery) delivered.push(delivery);
        }

        return delivered;
      }),
  };
}
