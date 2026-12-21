import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { uuidPart } from "../messengers/shared-origin.ts";
import { privateChatTurn } from "./chat-activity.ts";
import { desktopChoice } from "./desktop-approval.ts";
import { resetPrivateMessageFloor } from "./reset-conversation-scope.ts";
import type { BotTurn } from "./types.ts";

/** A hint for list_workers only. Check availability after choosing the last approval so a missing
 * computer cannot silently fall back to an older target. For a parked answer, scope the original request too. */
export function privateDesktopTarget(owner: string, turn: BotTurn) {
  return Effect.gen(function* () {
    if (!(yield* desktopChoice(turn))) return undefined;
    const sql = yield* SqlClient.SqlClient;

    const [last] = yield* sql<{ worker_id: string }>`SELECT c.arguments->>'worker_id' AS worker_id
      FROM bots b JOIN bot_messages head ON head.bot_id=b.id AND head.turn_id=${turn.id} AND head.message_key='input'
      JOIN bot_messages previous ON previous.bot_id=b.id AND previous.message_key='input' AND previous.seq<head.seq
      JOIN bot_turns prior ON prior.id=previous.turn_id AND prior.bot_id=b.id
      JOIN bot_tool_calls c ON c.turn_id=prior.id
      JOIN bot_approvals a ON a.id=c.id AND a.turn_id=prior.id AND a.bot_id=b.id
      LEFT JOIN bot_approvals q ON previous.sender_id='system' AND previous.kind='event'
        AND q.id=${uuidPart(sql, sql`prior.client_request_id`, 2)} AND prior.client_request_id='parked:'||q.id
        AND q.bot_id=b.id AND q.kind='question' AND q.parked AND q.status='approved'
      JOIN bot_turns t ON t.id=coalesce(q.turn_id,prior.id) AND t.bot_id=b.id
      JOIN bot_messages m ON m.turn_id=t.id AND m.seq<=previous.seq
      WHERE b.id=${turn.bot_id} AND b.owner_user_id=${owner} AND ${ownerBotInput(sql)}
        AND ${resetPrivateMessageFloor(sql, turn.bot_id)} AND prior.hops=0 AND ${privateChatTurn(sql, sql`prior`)}
        AND c.tool->>'source'='platform' AND (c.tool->>'name'='use_desktop'
          OR (c.tool->>'name'='start_thread' AND c.arguments->>'required_agent_tool'='desktop'))
        AND a.kind='approval' AND a.status='approved'
        AND a.rule_options->0->>'kind'='desktop' AND a.rule_options->0->>'targetId'=c.arguments->>'worker_id'
      ORDER BY previous.seq DESC,a.created_at DESC,a.id DESC LIMIT 1`;

    return { workerId: last?.worker_id };
  });
}
