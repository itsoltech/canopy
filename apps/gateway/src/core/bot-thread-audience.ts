import type { BotTurn, StoredCall } from "../bots/types.ts";
import type { JsonValue } from "@canopy/domain";
import {
  botMemoryAccessOf,
  botMessageTarget,
  deliveredQuestionRequest,
  isTriggerRoutine,
  parkedOrigins,
  priorWakeupTurns,
  threadInAudience,
  triggerListableScheduleIds,
  triggerListableThreadIds,
  triggerTarget,
} from "../bots/store-thread-audience.ts";
import { isJsonArray } from "../bots/json.ts";
import { oneTimePermissionDecision } from "../bots/tools/interaction-permission.ts";
import { usesThreadConnection } from "../bots/thread-tools.ts";
import { Predicate } from "effect";
import { splitId } from "@canopy/domain/computers";
import { isUuid } from "../store/agent-bus-queries.ts";
import { Invalid } from "../store/errors.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { canSendToProjectThread } from "./bot-project-thread-control.ts";
import { sharedDelegatedThreads } from "./bot-shared-threads.ts";
import { forwardingIds } from "../bots/forwarding.ts";
import { THREAD_AUDIENCE_ERROR } from "../errors.ts";

/** The lease, durable input and reply recipient determine capability even when a native bot session is reused. */
export async function botThreadAudience(core: GatewayCore, turn: BotTurn): Promise<string> {
  const { actions, options } = core[coreState];
  const access = await actions.run(botMemoryAccessOf(options.userId, turn));

  if (access.conversationId) return `conversation:${turn.bot_id}:${access.conversationId}`;
  const scope = access.scopes[0];

  // Routine and trigger runs read the owner's threads; a trigger also needs them to inspect its events.
  if (scope?.kind === "bot" && (access.canWrite || access.trigger)) return "";

  if (scope?.kind === "bot" && turn.routine_id) return `routine:${scope.botId}:${turn.routine_id}`;

  return `turn:${turn.bot_id}:${turn.id}`;
}

/**
 * An empty list means an owner-wide read. Continuing a delegation can include prior wakeup turns, also through
 * parked continuations of a wakeup.
 */
export async function botThreadAudiences(core: GatewayCore, turn: BotTurn, includePriorWakeups: boolean) {
  const current = await botThreadAudience(core, turn);

  if (!current) return [];

  if (!includePriorWakeups || !current.startsWith("turn:")) return [current];
  const { actions } = core[coreState];

  const origins = turn.client_request_id.startsWith("parked:") ? await actions.run(parkedOrigins(turn)) : [];

  const root = origins.at(-1) ?? turn;

  const ancestors = root.client_request_id.startsWith("wakeup:") ? await actions.run(priorWakeupTurns(root)) : [];

  return [
    current,
    ...[...origins.map((t) => t.id), ...ancestors.map(({ turn_id }) => turn_id)].map(
      (id) => `turn:${turn.bot_id}:${id}`,
    ),
  ];
}

export async function requireThreadAudience(
  core: GatewayCore,
  id: string,
  audiences: readonly string[],
  writing: boolean,
) {
  if (!audiences.length && !writing) return;

  if (!(await matchesThreadAudience(core, id, audiences))) throw new Invalid(THREAD_AUDIENCE_ERROR);
}

async function matchesThreadAudience(core: GatewayCore, id: string, audiences: readonly string[]) {
  const { actions, options } = core[coreState];

  return actions.run(threadInAudience(options.userId, id, audiences));
}

/** Project-scope sends can cross audiences without granting a route back into the source conversation. */
export async function authorizeBotThreadMessage(
  core: GatewayCore,
  turn: BotTurn,
  call: StoredCall,
  id: string,
  audiences: readonly string[],
  mode: "prepare" | "execute",
) {
  const projectTextOnly = !forwardingIds(call.arguments).length;

  if (audiences.length) {
    if ((await matchesThreadAudience(core, id, audiences)) || (await sharedDelegatedThreads(core, turn, id)).length)
      return;

    if (projectTextOnly && (await canSendToProjectThread(core, turn, id))) return { projectControl: true as const };
    throw new Invalid(THREAD_AUDIENCE_ERROR);
  }

  const { actions, options } = core[coreState];

  const target = await actions.run(botMessageTarget(options.userId, turn, call.id, id));

  if (!target) throw new Invalid(THREAD_AUDIENCE_ERROR);

  if (!target.restricted || (await sharedDelegatedThreads(core, turn, id)).length) return;

  if (projectTextOnly && (await canSendToProjectThread(core, turn, id))) return { projectControl: true as const };

  if (mode === "execute" && !target.approved) throw new Invalid("Sending to this thread needs your approval.");

  return { restrictedThread: { id: target.id, title: target.title } };
}

/** A private callback can answer its delivered question without opening the watched thread's transcript. */
async function deliveredQuestion(core: GatewayCore, turn: BotTurn, call: StoredCall) {
  const id = call.arguments["thread_id"];

  if (!Predicate.isString(id) || !isUuid(id) || !["answer_interaction", "read_thread"].includes(call.tool.name)) return;
  const { actions, options } = core[coreState];

  if (turn.conversation_id) return;
  const request = (await actions.run(deliveredQuestionRequest(options.userId, turn, id)))?.request_id;

  if (request && (call.tool.name === "read_thread" || call.arguments["request_id"] === request)) return request;

  return undefined;
}

/** Check before any approval preview or history fetch. Remote history is attested by its own home. */
/** An event trigger run: it reads the owner's threads, but none delegated from an external conversation. */
export async function triggerThreadReads(core: GatewayCore, turn: BotTurn) {
  if (!turn.routine_id) return false;
  const { actions } = core[coreState];

  return actions.run(isTriggerRoutine(turn.routine_id));
}

const TRIGGER_THREAD_ERROR =
  "Event trigger runs read threads of this computer that were not delegated from a conversation.";

type Argument = [string, JsonValue | undefined];

function threadArguments(call: StoredCall): Argument[] {
  const ids = call.tool.name === "archive_threads" ? call.arguments["thread_ids"] : undefined;

  return [
    ["thread_id", call.arguments["thread_id"]],
    ["parent_thread_id", call.arguments["parent_thread_id"]],
    ...(isJsonArray(ids) ? ids.map((id): Argument => ["thread_id", id]) : []),
  ];
}

async function requireTriggerThreads(core: GatewayCore, call: StoredCall) {
  const { actions, options } = core[coreState];

  const nested = call.arguments["new_thread"];

  // A schedule's new thread can name its parent too.
  const parent =
    Predicate.isObject(nested) && !Array.isArray(nested) && "parent_thread_id" in nested
      ? nested["parent_thread_id"]
      : undefined;

  const refs: Argument[] = [
    ...threadArguments(call),
    ...["request_id", "schedule_id"].map((key): Argument => [key, call.arguments[key]]),
    ["parent_thread_id", parent],
  ];

  for (const [key, id] of refs) {
    // A reminder of this bot is not a platform schedule.
    if (!Predicate.isString(id) || (key === "schedule_id" && call.arguments["scope"] === "wakeup")) continue;
    const ref = ["request_id", "schedule_id"].includes(key) ? id : (core.computers?.redirects.map("thread", id) ?? id);

    if (splitId(ref).node || !isUuid(ref)) throw new Invalid(TRIGGER_THREAD_ERROR);

    if (!(await actions.run(triggerTarget(options.userId, key, ref)))) throw new Invalid(TRIGGER_THREAD_ERROR);
  }
}

/** Of these schedules, the ones an event trigger run may list. */
export async function triggerListableSchedules(core: GatewayCore, ids: readonly string[]) {
  const { actions, options } = core[coreState];

  return actions.run(triggerListableScheduleIds(options.userId, ids));
}

/** Of these local threads, the ones an event trigger run may list. */
export async function triggerListableThreads(core: GatewayCore, ids: readonly string[]) {
  const { actions, options } = core[coreState];

  return actions.run(triggerListableThreadIds(options.userId, ids));
}

export async function authorizeBotThreadCall(
  core: GatewayCore,
  turn: BotTurn,
  call: StoredCall,
  mode: "prepare" | "execute" = "execute",
) {
  if (
    call.tool.source !== "platform" ||
    (!usesThreadConnection(call.tool.name) && call.tool.name !== "send_bot_message")
  )
    return;

  if (await triggerThreadReads(core, turn)) await requireTriggerThreads(core, call);
  const name = call.tool.name;

  if (name === "answer_interaction" && turn.conversation_id) {
    const { actions, options } = core[coreState];
    const request = await actions.run(deliveredQuestionRequest(options.userId, turn));

    if (
      !request ||
      request.thread_id !== call.arguments["thread_id"] ||
      request.request_id !== call.arguments["request_id"] ||
      !oneTimePermissionDecision(call.arguments)
    )
      throw new Invalid(THREAD_AUDIENCE_ERROR);
  }

  const audiences = await botThreadAudiences(core, turn, ["get_thread", "read_thread", "send_message"].includes(name));

  const keys = ["request_id", "bot_id"];

  if (name === "start_thread" || name === "fork_thread") keys.push("workspace_id", "project_id");

  const threads = threadArguments(call);

  for (const [key, id] of [...threads, ...keys.map((key): Argument => [key, call.arguments[key]])]) {
    if (!Predicate.isString(id)) continue;

    const ref =
      key === "thread_id" || key === "parent_thread_id"
        ? (core.computers?.redirects.map("thread", id) ?? id)
        : key === "bot_id"
          ? (core.computers?.redirects.map("bot", id) ?? id)
          : id;

    // A bot exchange can cross homes because the destination must accept an isolated bot turn.
    if (name === "send_bot_message" && key === "bot_id" && !turn.conversation_id) continue;

    if (audiences.length && splitId(ref).node)
      throw new Invalid("Choose a thread on this computer for delegated work from this conversation.");
  }

  if (
    audiences.length &&
    (["create_schedule", "update_schedule", "set_schedule_status"].includes(name) ||
      (["list_schedules", "cancel_schedule"].includes(name) && call.arguments["scope"] !== "wakeup"))
  )
    throw new Invalid("Platform schedules are unavailable to this conversation.");

  if (audiences.length) {
    const id = call.arguments["thread_id"];

    if (Predicate.isString(id) && ["get_thread", "read_thread", "answer_interaction"].includes(name)) {
      const ref = core.computers?.redirects.map("thread", id) ?? id;

      if ((await sharedDelegatedThreads(core, turn, ref)).length) return;
    }

    const question = await deliveredQuestion(core, turn, call);

    if (question) return { questionId: question };
  }

  const writing = ["start_thread", "fork_thread", "set_goal", "answer_interaction"].includes(name);

  for (const [, target] of threads) {
    if (!Predicate.isString(target)) continue;
    const ref = core.computers?.redirects.map("thread", target) ?? target;

    if (splitId(ref).node) continue;

    if (name === "send_message") {
      const access = await authorizeBotThreadMessage(core, turn, call, ref, audiences, mode);

      if (access) return access;
    } else await requireThreadAudience(core, ref, audiences, writing);
  }

  return undefined;
}
