import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { Invalid } from "../store/errors.ts";
import { pendingConnectors } from "./connector-continuation.ts";
import { pendingVault } from "./vault-continuation.ts";
import { isSqlite } from "./storage.ts";
import type { PendingRequest } from "./pending-source.ts";
import type { BotTurn, StoredCall } from "./types.ts";

// This is a veto, never positive authorization. Ambiguous changes still require
// an explicit decision per card and missing evidence always blocks resumption.
function withdrawal(text: string, source: PendingRequest, requests: PendingRequest[]) {
  // A cancellation naming one exact, quoted account does not cancel the rest.
  // Never treat a free-form substring (or a name in tool output) as an instruction.
  const named = /^(?:cancel|stop|anuluj|wstrzymaj) (?:“([^”]+)”|"([^"]+)"|„([^”]+)”)[.!]?$/iu.exec(text.trim());
  const name = named?.slice(1).find(Boolean);

  if (name && requests.filter((request) => request.target === name).length === 1) return source.target === name;

  return /(?:^|[^\p{L}])(?:stop|cancel|abort|forget|instead|never mind|nevermind|do not|don['’]t|changed my mind|change (?:the|my)|anuluj|wstrzymaj|odwołaj|odwolaj|zamiast|jednak|zmień|zmien|rezygnuję|nie (?:rób|rob|łącz|lacz|loguj|sprawdzaj|kontynuuj))(?:$|[^\p{L}])/iu.test(
    text.normalize("NFC"),
  );
}

export function reviewPendingRequests(sql: SqlClient.SqlClient, owner: string, turn: BotTurn, call: StoredCall) {
  return Effect.gen(function* () {
    const [reviewer] = yield* sql<{ id: string; input: string }>`SELECT m.id,t.input
      FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id JOIN bots b ON b.id=t.bot_id
      WHERE t.id=${turn.id} AND b.id=${turn.bot_id} AND b.owner_user_id=${owner}
        AND ${ownerBotInput(sql)} AND t.status='running' AND m.text=t.input AND t.steer_target_id IS NULL
        AND CAST(m.quotes AS TEXT)='[]' AND CAST(m.attachments AS TEXT)='[]'
        AND NOT EXISTS (SELECT 1 FROM bot_messages steer WHERE steer.turn_id=t.id AND steer.message_key LIKE 'steer:%')`;

    const id = call.arguments["id"];
    const decision = call.arguments["decision"];
    const list = id === undefined && decision === undefined;

    if (!reviewer) {
      if (list) return { requests: [] };

      return yield* Effect.fail(new Invalid("Review requests from an independent private owner message."));
    }

    const requests = [
      ...(yield* pendingConnectors(sql, owner, turn)),
      ...(isSqlite(sql) ? yield* pendingVault(sql, owner, turn) : []),
    ];

    if (list) return { requests };
    const source = requests.find((request) => request.id === id);

    if (!source || (decision !== "unrelated" && decision !== "cancel"))
      return yield* Effect.fail(new Invalid("Choose a pending request and a decision."));

    // A reference copied from another turn is insufficient. The bot must have
    // seen this task on the current turn, and the task must still match.
    const entries = isSqlite(sql)
      ? sql`json_each(listed.result, '$.requests')`
      : sql`jsonb_array_elements(listed.result->'requests')`;

    const [receipt] = yield* sql<{
      revision: string;
    }>`SELECT md5(m.id||md5(m.text)||later.id||md5(later.text)) AS revision
      FROM bot_messages m JOIN bot_messages later ON later.bot_id=m.bot_id
      WHERE m.id=${source.message_id} AND later.id=${reviewer.id}
        AND EXISTS (SELECT 1 FROM bot_tool_calls listed JOIN ${entries} req ON true
          WHERE listed.turn_id=later.turn_id AND listed.status='completed' AND listed.tool->>'source'='platform'
            AND listed.tool->>'name'='review_pending_requests' AND req.value->>'id'=${source.id}
            AND req.value->>'message_id'=CAST(m.id AS TEXT) AND req.value->>'task'=m.text)`;

    if (!receipt) return yield* Effect.fail(new Invalid("This request is no longer available."));

    return {
      id: source.id,
      decision: withdrawal(reviewer.input, source, requests) ? "cancel" : decision,
      revision: receipt.revision,
    };
  });
}
