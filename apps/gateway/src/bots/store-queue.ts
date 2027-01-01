import { currentOwnerAccess } from "../messengers/run-context-grant.ts";
import { turnRows, botRows, rowLock, databaseNow, jsonRows } from "./storage.ts";
import { create, toBinary, toJson } from "@bufbuild/protobuf";
import { bots, MentionKind, MentionSchema, type Mention, type ui } from "@canopy/contracts";
import { ConnectorFailure } from "../connectors/store.ts";
import { connectorLabel } from "../connectors/catalog.ts";
import { checkMentions, DEFAULT_BUS_LIMITS, mentionPlaceholder, type AttachmentLimits } from "@canopy/domain";
import { finishChannelTurn, skippedSlackReply } from "../messengers/store-outbound.ts";
import { activeChannelTurn, admitChannelContinuation } from "../messengers/conversation-access.ts";
import { botImages } from "./attachments.ts";
import { storedBotImage } from "../store/attachments.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid } from "../store/store.ts";
import { routineActivity } from "./routine-activity.ts";
import { botQuotes } from "./quotes.ts";
import { nextHop } from "./policy.ts";
import { originOf, routineStore, type RoutineOrigin } from "./routines.ts";
import type { BotRow, BotSteerDelivery, BotTurn, StoredCall } from "./types.ts";
import { botConfiguration, uuid } from "./store-views.ts";
import type { BotAccess } from "./store-access.ts";
import type { botConfig } from "./store-config.ts";
import { chatSteerTarget } from "./store-chat-steer.ts";
import { currentBotInput, ownerRecipient } from "../bot-current-input.ts";
import { botOperationResultSql, classifyBotOperation, type BotOperationOutcome } from "./operation-outcome.ts";
import { enqueueFinishCheck } from "../finish-check/admission.ts";
import { finishParked } from "./parked.ts";

type BotTurnKey = Pick<BotTurn, "id">;

type EnqueueOptions = RoutineOrigin & {
  hops?: number;
  sender?: string;
  replyTo?: string;
  exchangeId?: string;
  event?: boolean;
  displayText?: string;
  mentions?: readonly Mention[];
  quotes?: readonly ui.Quote[];
  attachmentIds?: readonly string[];
  attachmentLimits?: AttachmentLimits | undefined;
  draftRevision?: bigint | undefined;
  steer?: boolean;
  voiceTurnId?: string;
  resumeApprovalId?: string;
  deferQuestionEvent?: boolean;
};

function ownerSteer(
  target: Pick<BotSteerDelivery, "turnId" | "workerId">,
  botId: string,
  inputId: string,
  messageId: string,
  created: Date | string,
  input: string,
): BotSteerDelivery {
  const text = currentBotInput(
    {
      turn_id: target.turnId,
      source: { provider: "canopy", sender: "user" },
      message_id: messageId,
      owner_message: true,
      created_at: new Date(created).toISOString(),
      reply_recipient: ownerRecipient,
    },
    input,
  );

  return { ...target, botId, inputId, text };
}

const priorInput = (sql: SqlClient.SqlClient, botId: string, requestId: string) =>
  sql<BotTurnKey>`SELECT id FROM bot_turns WHERE bot_id = ${botId} AND client_request_id = ${requestId}`.pipe(
    Effect.map(([turn]) => turn && { id: turn.id, created: false, steer: undefined }),
  );

/** Queues a bot turn with its message (user, bot, routine or system input). */
function botEnqueue(
  sql: SqlClient.SqlClient,
  {
    active,
    changed,
    connections,
    requireEnabled,
  }: Pick<BotAccess, "active" | "changed" | "connections" | "requireEnabled">,
) {
  return (user: string, requestedBotId: string, input: string, requestId: string, options: EnqueueOptions = {}) =>
    sql.withTransaction(
      Effect.gen(function* () {
        yield* requireEnabled(user);
        const { id: botId } = yield* active(user, requestedBotId, true);

        if (input.length > 100_000 || !requestId || requestId.length > 200)
          return yield* Effect.fail(new Invalid("valid text and client_request_id are required"));

        // A retry returns the original turn even if a mentioned bot was deleted since acceptance.
        const previous = yield* priorInput(sql, botId, requestId);

        if (previous) return previous;

        if (options.conversationId)
          yield* admitChannelContinuation(sql, botId, options.conversationId, options.slackContextEpoch);

        const quotes = yield* botQuotes(
          sql,
          user,
          options.quotes ?? [],
          options.displayText ?? input,
          options.mentions,
        );

        const images = yield* botImages(sql, user, options.attachmentIds ?? [], options.attachmentLimits);
        const files = new Map(images.map((a) => [a.id, a]));

        if (!input.trim() && quotes.length === 0 && !images.length)
          return yield* Effect.fail(new Invalid("Write a message or attach an image."));

        const mentions = yield* Effect.try({
          try: () => checkMentions(input, options.mentions ?? []),
          catch: (error) => new Invalid(error instanceof Error ? error.message : "invalid mentions"),
        });

        const checked: Mention[] = [];

        for (const mention of mentions) {
          if (input.slice(mention.start, mention.end) !== mentionPlaceholder(mention))
            return yield* Effect.fail(new Invalid("mention must have a matching @name range"));

          if (mention.kind === MentionKind.ATTACHMENT) {
            const image = files.get(mention.name);

            if (!image) return yield* Effect.fail(new Invalid("This image is unavailable. Upload it again."));
            checked.push(create(MentionSchema, { ...mention, label: image.name, source: "image", path: "" }));
            continue;
          }

          if (mention.kind === MentionKind.CONNECTOR) {
            const account = yield* connections
              .authorize({ userId: user, botId, accountId: mention.name })
              .pipe(
                Effect.mapError((error) =>
                  error instanceof ConnectorFailure ? new Invalid("Connector access denied") : error,
                ),
              );

            checked.push(
              create(MentionSchema, {
                kind: MentionKind.CONNECTOR,
                name: account.id,
                source: account.connector_type,
                label: `${connectorLabel(account.connector_type)} · ${account.name}`,
                start: mention.start,
                end: mention.end,
              }),
            );
            continue;
          }

          if (mention.kind !== MentionKind.BOT || mention.name.toLowerCase() === botId)
            return yield* Effect.fail(new Invalid("only other bots or granted connectors can be mentioned"));
          const target = yield* active(user, mention.name);
          // Labels/paths from the client are never authority. Snapshot the owner's bot name for model context.
          checked.push(
            create(MentionSchema, {
              kind: MentionKind.BOT,
              name: target.id,
              label: botConfiguration(target).name,
              start: mention.start,
              end: mention.end,
            }),
          );
        }

        const turnId = options.voiceTurnId ?? uuid();

        const target =
          options.steer && !checked.length && !quotes.length && !images.length
            ? yield* chatSteerTarget(sql, botId, { waitForHandoff: true })
            : undefined;

        const routine = options.routineId
          ? (yield* sql<{
              instructions: string;
              kind: string;
            }>`SELECT instructions, kind FROM bot_routines WHERE id = ${options.routineId} AND bot_id = ${botId} AND enabled AND deleted_at IS NULL`)[0]
          : undefined;

        if (options.routineId && !routine) return yield* Effect.fail(new Invalid("routine is disabled or deleted"));

        const storedInput = routine
          ? `${routine.kind === "trigger" ? "Event trigger" : "Routine"} instructions (${options.routineTitle}):\n${routine.instructions}\n\n${input}`
          : input;

        const inserted =
          yield* sql`INSERT INTO bot_turns(id, bot_id, client_request_id, input, hops, reply_to_bot_id, exchange_id, routine_id, routine_title, conversation_id, steer_target_id, resume_approval_id)
      VALUES (${turnId}, ${botId}, ${requestId}, ${storedInput}, ${options.hops ?? 0}, ${options.replyTo ?? null}, ${options.exchangeId ?? null}, ${options.routineId ?? null}, ${options.routineTitle ?? ""}, ${options.conversationId ?? null}, ${target?.turnId ?? null}, ${options.resumeApprovalId ?? null})
      ON CONFLICT(bot_id, client_request_id) DO NOTHING RETURNING id`;

        if (!inserted.length) return (yield* priorInput(sql, botId, requestId))!;

        for (const image of images)
          yield* sql`UPDATE attachments SET bot_id=${botId}, bot_turn_id=${turnId}
            WHERE id=${image.id} AND thread_id IS NULL AND bot_id IS NULL`;

        if (options.draftRevision !== undefined)
          yield* sql`UPDATE bot_composer_drafts SET payload=${toBinary(bots.BotComposerDraftSchema, create(bots.BotComposerDraftSchema))}, revision=revision+1
            WHERE bot_id=${botId} AND owner_user_id=${user} AND revision=${options.draftRevision}`;

        const messageId = uuid();

        const [message] =
          options.routineId || options.deferQuestionEvent
            ? []
            : yield* sql<{
                created_at: Date | string;
              }>`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text, exchange_id, mentions, quotes, attachments)
      VALUES (${messageId}, ${botId}, ${turnId}, 'input', ${options.sender ?? "user"}, ${botId}, ${options.event ? "event" : "message"}, ${options.displayText ?? input}, ${options.exchangeId ?? null}, ${JSON.stringify(checked.map((m) => toJson(MentionSchema, m)))}, ${JSON.stringify(quotes)}, ${JSON.stringify(images.map(storedBotImage))})
      ON CONFLICT(turn_id, message_key) DO NOTHING RETURNING created_at`;

        yield* changed(botId);

        const steer = target && message && ownerSteer(target, botId, turnId, messageId, message.created_at, input);

        return { id: turnId, created: true, steer };
      }),
    );
}

const outcomeLabels = {
  parked: "Waiting for approval",
  denied: "Action declined",
  failed: "Tool call failed",
  unknown: "Outcome unconfirmed",
  accepted: "Request accepted",
  performed: "Completed background actions",
} satisfies Record<Exclude<BotOperationOutcome, "read">, string>;

function parkedLabel(status: string | null, question: boolean) {
  if (status === "discarded") return question ? "Question dismissed" : outcomeLabels.denied;

  if (status === "expired") return "Request expired";

  if (status === "approved") return question ? "Question answered" : "Action approved";

  return question ? "Waiting for your answer" : outcomeLabels.parked;
}

function routineOutcome(sql: SqlClient.SqlClient, turn: BotTurn, status: "completed" | "failed" | "interrupted") {
  return Effect.gen(function* () {
    const labels = new Set<string>(status === "completed" ? [] : [`Run ${status}`]);

    const calls = yield* sql<Pick<StoredCall, "tool" | "status" | "result"> & { approval: string | null }>`
      SELECT c.tool,c.status,a.status AS approval,${botOperationResultSql(sql)} AS result
      FROM bot_tool_calls c LEFT JOIN bot_approvals a ON a.id=c.id AND a.parked
      WHERE c.turn_id=${turn.id} ORDER BY c.id`.pipe(jsonRows(sql, "tool", "result"));

    const sent = yield* sql`SELECT id FROM bot_messages WHERE turn_id=${turn.id} AND message_key LIKE 'user:%' LIMIT 1`;

    if (sent.length) labels.add("Sent you a message");

    const cards = yield* sql<{ kind: string; status: string }>`SELECT DISTINCT a.kind,a.status
      FROM bot_approvals a JOIN bot_turns original ON original.id=a.turn_id
      WHERE original.routine_id=${turn.routine_id} AND a.bot_id=${turn.bot_id} AND a.parked
        AND (a.status='pending' OR (a.status IN ('discarded','expired')
          AND 'parked:' || CAST(a.id AS TEXT)=${turn.client_request_id}))`;

    for (const card of cards) labels.add(parkedLabel(card.status, card.kind === "question"));

    for (const call of calls) {
      const outcome = classifyBotOperation(call.tool, call.status, call.result);

      if (outcome === "read") continue;

      if (outcome === "parked") labels.add(parkedLabel(call.approval, call.tool.name === "ask_user"));
      else if (!(outcome === "performed" && sent.length && call.tool.name === "message_user"))
        labels.add(outcomeLabels[outcome]);
    }

    if (labels.size > 1 && labels.delete(outcomeLabels.performed)) labels.add("Some actions completed");

    return labels.size ? [...labels].join(" · ") : "Nothing to report";
  });
}

/** The turn queue: enqueue, finish (with replies to other bots) and routines. */
export function botQueue(sql: SqlClient.SqlClient, access: BotAccess) {
  const { changed, lease, owned } = access;
  const submitInput = botEnqueue(sql, access);

  const enqueue = (...args: Parameters<typeof submitInput>) =>
    submitInput(...args).pipe(Effect.map((input) => input.id));

  const finish = (
    request: BotTurn,
    outcome: "completed" | "failed" | "interrupted",
    answer: string,
    errorCode = "",
    errorSource = "",
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const turn = yield* lease(request);
        const authorized = !turn.ownerContext || (yield* currentOwnerAccess(sql, turn.id));
        const status = authorized ? outcome : "interrupted";
        const generatedText = authorized ? answer : "";

        const bot =
          (yield* sql<BotRow>`SELECT *, CAST(revision AS TEXT) AS revision, CAST(last_read_seq AS TEXT) AS last_read_seq FROM bots WHERE id = ${turn.bot_id} ${rowLock(sql)}`.pipe(
            botRows(sql),
          ))[0]!;

        const text =
          turn.conversation_id &&
          status === "completed" &&
          generatedText.trim() &&
          (yield* skippedSlackReply(sql, turn.id))
            ? ""
            : generatedText;

        if (text.trim() && !turn.reaction_input && !turn.routine_id && !turn.handoff_configuration)
          yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text, exchange_id, error_code, error_source)
      VALUES (${uuid()}, ${turn.bot_id}, ${turn.id}, 'answer', ${turn.bot_id}, ${turn.conversation_id ? "channel" : (turn.reply_to_bot_id ?? turn.remote_recipient_ref ?? "user")}, ${status === "completed" ? "message" : "event"}, ${text}, ${turn.exchange_id}, ${errorCode}, ${errorSource})
      ON CONFLICT(turn_id, message_key) DO NOTHING`;

        if (turn.conversation_id) yield* finishChannelTurn(sql, turn, status, text);
        yield* sql`UPDATE bot_turns SET status = ${status}, lease_token = NULL, lease_until = NULL, finished_at = ${databaseNow(sql)} WHERE id = ${turn.id}`;
        yield* sql`UPDATE bot_approvals SET status = 'expired', answered_at = ${databaseNow(sql)} WHERE turn_id = ${turn.id} AND status = 'pending' AND NOT parked`;
        yield* finishParked(sql, turn, generatedText);
        yield* sql`UPDATE bots SET status_line = '', revision = revision + 1, updated_at = ${databaseNow(sql)} WHERE id = ${turn.bot_id}`;

        if (
          status === "completed" &&
          text.trim() &&
          !turn.conversation_id &&
          !turn.routine_id &&
          !turn.hops &&
          !turn.handoff_configuration &&
          !turn.reaction_input &&
          !turn.reply_to_bot_id &&
          !turn.exchange_id
        )
          yield* enqueueFinishCheck(sql, {
            kind: "bot",
            owner: bot.owner_user_id,
            scopeId: bot.id,
            actorId: bot.id,
            sourceId: turn.id,
          });

        if (turn.routine_id) {
          yield* routineActivity(sql, turn, status);

          const outcome = yield* routineOutcome(sql, turn, status);
          yield* sql`UPDATE bot_routines SET last_outcome = ${outcome}, updated_at = ${databaseNow(sql)} WHERE id = ${turn.routine_id}`;
        }

        if (status === "completed" && turn.reply_to_bot_id && text) {
          const target =
            yield* sql<BotRow>`SELECT *, CAST(revision AS TEXT) AS revision, CAST(last_read_seq AS TEXT) AS last_read_seq FROM bots WHERE id = ${turn.reply_to_bot_id} AND owner_user_id = ${bot.owner_user_id} AND deleted_at IS NULL AND archived_at IS NULL`.pipe(
              botRows(sql),
            );

          const source = turn.exchange_id
            ? (yield* sql<BotTurn>`SELECT t.*, CAST(t.slack_context_epoch AS TEXT) AS slack_context_epoch FROM bot_tool_calls c JOIN bot_turns t ON t.id = c.turn_id WHERE c.id = ${turn.exchange_id}`.pipe(
                turnRows(sql),
              ))[0]
            : undefined;

          if (target[0] && turn.hops < DEFAULT_BUS_LIMITS.maxHops && (yield* originEnabled(source)))
            yield* enqueue(
              bot.owner_user_id,
              turn.reply_to_bot_id,
              `Message from ${botConfiguration(bot).name}: ${text}`,
              `reply:${turn.id}`,
              {
                hops: nextHop(turn.hops),
                sender: turn.bot_id,
                exchangeId: turn.exchange_id!,
                event: true,
                ...originOf(source),
              },
            );
        }
      }),
    );

  const routines = routineStore(sql, { owned, changed, enqueue });

  const originEnabled = (turn: BotTurn | undefined) =>
    Effect.gen(function* () {
      if (turn?.conversation_id && !(yield* activeChannelTurn(sql, turn.id))) return false;

      if (!turn?.routine_id) return true;

      return (
        (yield* sql`SELECT id FROM bot_routines WHERE id=${turn.routine_id} AND enabled AND deleted_at IS NULL`)
          .length > 0
      );
    });

  return { enqueue, submitInput, finish, routines, originEnabled };
}

export type BotCore = BotAccess & ReturnType<typeof botConfig> & ReturnType<typeof botQueue>;
