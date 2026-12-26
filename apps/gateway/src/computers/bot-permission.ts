import { SSH_SHELL } from "../store/ssh-permission.ts";
import { clone, create, toJson } from "@bufbuild/protobuf";
import { type computerLink as link, ui } from "@canopy/contracts";
import { qualifyId, splitId } from "@canopy/domain/computers";
import { BotStore } from "../bots/store.ts";
import { oneTimePermissionDecision, savedInteractionApproval } from "../bots/tools/interaction-permission.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import {
  CHECK_BOT_PERMISSION,
  DECIDE_BOT_PERMISSION,
  fail,
  text,
  uuid,
  type Actor,
  type Arguments,
} from "./agents-context.ts";
import { requireAgentModules } from "./agents-module-access.ts";
import type { LinkedAgents } from "./agents.ts";
import { LINKED_BOT_PERMISSION } from "./capabilities.ts";
import { qualify } from "./remote-ids.ts";

function permissionTarget(args: Arguments) {
  return {
    thread_id: splitId(text(args, "thread_id")).id,
    request_id: splitId(text(args, "request_id")).id,
  };
}

export async function canDecideLinkedPermission(this: LinkedAgents, turn: BotTurn, call: StoredCall) {
  const thread = text(call.arguments, "thread_id");
  const home = splitId(thread).node;

  if (!home || home !== splitId(text(call.arguments, "request_id")).node) return false;
  const node = await this.peer(thread);

  if (!this.gateway.computers?.capabilities(node).includes(LINKED_BOT_PERMISSION)) return false;

  return (
    (await this.call(
      node,
      CHECK_BOT_PERMISSION,
      { id: turn.bot_id, kind: "bot", hops: turn.hops + 1, name: "" },
      call.id,
      permissionTarget(call.arguments),
    )) === true
  );
}

export async function answerLinkedInteraction(
  host: LinkedAgents,
  node: string,
  actor: Actor,
  turn: BotTurn,
  call: StoredCall,
  projectScope?: readonly string[],
) {
  const args = call.arguments;

  const approved = await host.scope.transaction(async () => {
    await host.scope.run(BotStore.use((s) => s.remoteStarted(turn, call, true, projectScope)));

    // Read the saved decision under the same bot lease as the remote dispatch. A parked
    // continuation has its own approved receipt and may still answer another bot's request.
    const receipt = await host.scope.run(savedInteractionApproval(turn, call));

    if (receipt === false) return fail("This answer needs the owner's approval.");

    if (receipt) return true;

    if (!oneTimePermissionDecision(args) || !host.gateway.computers?.capabilities(node).includes(LINKED_BOT_PERMISSION))
      return fail("This answer needs the owner's approval.");

    return false;
  });

  if (!approved)
    return host.call(node, DECIDE_BOT_PERMISSION, actor, call.id, {
      ...permissionTarget(args),
      allow: args["allow"]!,
      message: text(args, "message", true),
    });

  return toJson(
    ui.InteractionSchema,
    (
      await host.ui(
        "AnswerInteraction",
        create(ui.AnswerInteractionRequestSchema, {
          requestId: text(args, "request_id"),
          botThreadAccess: true,
          allow: args["allow"] === true,
          allowForSession: args["allow_for_session"] === true,
          cancelled: args["cancelled"] === true,
          message: text(args, "message", true),
          answerJson: args["answers"] ? JSON.stringify({ answers: args["answers"] }) : "",
        }),
        ui.AnswerInteractionResponseSchema,
      )
    ).interaction!,
  );
}

export async function receiveBotPermission(
  host: LinkedAgents,
  node: string,
  call: link.LinkedAgentCall,
  args: Arguments,
) {
  const computers = host.gateway.computers;

  if (!computers?.hello().capabilities.includes(LINKED_BOT_PERMISSION))
    return fail("Both computers need an update for this permission decision.");

  if (call.actorKind !== "bot") return fail("A bot permission decision requires a bot actor.");
  const thread = text(args, "thread_id");
  const request = text(args, "request_id");
  const decide = call.operation === DECIDE_BOT_PERMISSION;

  if (!uuid(thread) || !uuid(request) || (decide && !oneTimePermissionDecision(args)))
    return fail("Invalid one-time permission decision.");
  const botRef = qualifyId(call.actorId, node);

  return host.scope.transaction(async () => {
    await requireAgentModules(host, "bot", "thread", true);

    // The pinned peer and the initiating call bind the bot to this individual turn.
    // A steer can become its own queued turn, but joining an existing turn grants no authority.
    const [eligible] = await host.query(
      (d) => `SELECT q.id FROM computer_peers p JOIN computer_agent_calls c
        ON c.owner_user_id=p.owner_user_id AND c.peer_node_id=p.node_id
        JOIN threads t ON t.id=c.target_id AND t.owner_user_id=c.owner_user_id
        JOIN turns u ON u.thread_id=t.id AND u.id=c.target_turn_id AND u.linked_call_id=c.call_id
        JOIN interaction_requests q ON q.thread_id=t.id AND q.turn_id=u.id
        WHERE p.owner_user_id=$1 AND p.node_id=$2 AND p.via_node_id IS NULL
        AND c.actor_id=$3 AND c.actor_kind='bot' AND c.direction='incoming' AND NOT c.detached
        AND c.target_kind='thread' AND c.operation IN ('spawn','send')
        AND (c.target_steer_id IS NULL OR EXISTS (SELECT 1 FROM turn_steers s WHERE s.id=c.target_steer_id
          AND s.thread_id=t.id AND s.status='queued' AND s.queued_turn_id=u.id))
        AND u.trigger='linked_agent' AND u.status IN ('queued','running')
        AND (u.input->'sender'->>'botId'=$6 OR (u.input->>'sender' IS NULL
          AND NOT EXISTS (SELECT 1 FROM computer_agent_calls other WHERE other.owner_user_id=c.owner_user_id
            AND other.direction='incoming' AND other.call_id=c.call_id AND other.target_id=t.id
            AND other.target_turn_id=u.id AND other.peer_node_id<>p.node_id)))
        AND q.id=$4 AND t.id=$5 AND q.kind='permission' AND q.tool_name<>$7 AND q.status='pending'
        AND q.question_call_id IS NULL AND (q.request->'questions') IS NULL AND t.archived_at IS NULL
        AND (q.expires_at IS NULL OR q.expires_at>${d.now}) AND t.memory_audience=''
        AND t.rewind_pending_id IS NULL AND u.rewind_id IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL ${decide ? d.lock : ""}`,
      [host.owner, node, call.actorId, request, thread, botRef, SSH_SHELL],
    );

    if (!decide) return Boolean(eligible);

    if (!eligible) return fail("Only the bot that started this turn can decide its pending permission.");

    const answer = await host.gateway.answerInteraction(
      create(ui.AnswerInteractionRequestSchema, {
        requestId: request,
        botThreadAccess: true,
        allow: args["allow"] === true,
        message: text(args, "message", true),
      }),
      botRef,
    );

    const result = clone(ui.InteractionSchema, answer);
    qualify(ui.InteractionSchema, result, computers.hello().nodeId);

    return toJson(ui.InteractionSchema, result);
  });
}
