import { priorThreadAudiences } from "../bots/prior-thread-audiences.ts";
import type { BotMemoryAccess } from "../bots/memory.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import type { JsonValue } from "@canopy/domain";
import {
  botMemoryAccessOf,
  botMessageTarget,
  deliveredQuestionRequest,
  isTriggerRoutine,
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

  return delegationAudience(turn, access);
}

function delegationAudience(turn: BotTurn, access: BotMemoryAccess) {
  if (access.conversationId) return `conversation:${turn.bot_id}:${access.conversationId}`;
  const scope = access.scopes[0];

  if (turn.reply_to_bot_id || turn.remote_recipient_ref || turn.exchange_id) return `turn:${turn.bot_id}:${turn.id}`;

  if (access.ownerAccess || (scope?.kind === "bot" && access.trigger)) return "";

  if (scope?.kind === "bot" && turn.routine_id) return `routine:${scope.botId}:${turn.routine_id}`;

  return `turn:${turn.bot_id}:${turn.id}`;
}

/**
 * An empty list means an owner-wide read. Continuing a delegation can include prior wakeup turns, also through
 * parked continuations of a wakeup.
 */
export async function botThreadAudiences(core: GatewayCore, turn: BotTurn, includePriorWakeups: boolean) {
  const { actions, options } = core[coreState];
  const access = await actions.run(botMemoryAccessOf(options.userId, turn));

  return audiencesFor(core, turn, access, includePriorWakeups);
}

async function audiencesFor(core: GatewayCore, turn: BotTurn, access: BotMemoryAccess, includePriorWakeups: boolean) {
  const { actions } = core[coreState];

  if (access.ownerAccess) return [];
  const current = delegationAudience(turn, access);

  if (!current) return [];

  if (!includePriorWakeups || !current.startsWith("turn:")) return [current];

  return [current, ...(await actions.run(priorThreadAudiences(turn)))];
}

export async function requireThreadAudience(
  core: GatewayCore,
  id: string,
  audiences: readonly string[],
  writing: boolean,
  denial = THREAD_AUDIENCE_ERROR,
) {
  if (!audiences.length && !writing) return;

  if (!(await matchesThreadAudience(core, id, audiences))) throw new Invalid(denial);
}

async function matchesThreadAudience(core: GatewayCore, id: string, audiences: readonly string[]) {
  const { actions, options } = core[coreState];

  return actions.run(threadInAudience(options.userId, id, audiences));
}

const MESSAGE_UNAVAILABLE = "This run cannot send to that thread. Ask the owner to check its status and access.";
const READ_UNAVAILABLE = "This run cannot read that thread. Ask the owner to check it in Canopy.";

/** Project-scope sends can cross audiences without granting a route back into the source conversation. */
export async function authorizeBotThreadMessage(
  core: GatewayCore,
  turn: BotTurn,
  call: StoredCall,
  id: string,
  audiences: readonly string[],
  mode: "prepare" | "execute",
) {
  const { actions, options } = core[coreState];
  const target = await actions.run(botMessageTarget(options.userId, turn, call.id, id));

  if (!target) throw new Invalid(MESSAGE_UNAVAILABLE);

  const inScope = audiences.length ? audiences.includes(target.memory_audience) : target.memory_audience === "";
  const shared = inScope || (await sharedDelegatedThreads(core, turn, id)).length > 0;

  if (target.archived) {
    if (audiences.length && !shared) throw new Invalid(MESSAGE_UNAVAILABLE);
    throw new Invalid("This thread is archived. Restore it before sending a message.");
  }

  if (shared || (!audiences.length && target.memory_audience === (await botThreadAudience(core, turn)))) return;

  if (!forwardingIds(call.arguments).length && (await canSendToProjectThread(core, turn, id)))
    return { projectControl: true as const };

  if (audiences.length) throw new Invalid(MESSAGE_UNAVAILABLE);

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

/** Trigger runs without verified owner access retain their local thread restriction. */
export async function triggerThreadReads(core: GatewayCore, turn: BotTurn) {
  if (!turn.routine_id) return false;
  const { actions, options } = core[coreState];

  if (!(await actions.run(isTriggerRoutine(turn.routine_id)))) return false;

  return !(await actions.run(botMemoryAccessOf(options.userId, turn))).ownerAccess;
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

  const { actions, options } = core[coreState];
  const access = await actions.run(botMemoryAccessOf(options.userId, turn));

  const audiences = await audiencesFor(
    core,
    turn,
    access,
    ["get_thread", "read_thread", "send_message"].includes(name),
  );

  if (name === "answer_interaction" && turn.conversation_id && !access.ownerAccess) {
    const request = await actions.run(deliveredQuestionRequest(options.userId, turn));

    if (
      !request ||
      request.thread_id !== call.arguments["thread_id"] ||
      request.request_id !== call.arguments["request_id"] ||
      !oneTimePermissionDecision(call.arguments)
    )
      throw new Invalid(THREAD_AUDIENCE_ERROR);
  }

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
    } else {
      const writable = writing && access.ownerAccess ? ["", delegationAudience(turn, access)] : audiences;
      const denial = name === "get_thread" || name === "read_thread" ? READ_UNAVAILABLE : THREAD_AUDIENCE_ERROR;
      await requireThreadAudience(core, ref, writable, writing, denial);
    }
  }

  return undefined;
}
