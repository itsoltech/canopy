import { botCommandUsage } from "../usage/bot-command.ts";
import { TurnOutcome } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { databaseNow } from "./storage.ts";

export function requireSettledHistory(sql: SqlClient.SqlClient, owner: string, bot: string, reset: string) {
  const members = sql`SELECT turn_id FROM bot_history_reset_turns WHERE reset_id=${reset}`;

  return Effect.gen(function* () {
    const busy = yield* sql`SELECT 1 FROM bot_turns WHERE id IN (${members}) AND (bot_id<>${bot}
        OR conversation_id IS NOT NULL OR status NOT IN ('completed','interrupted','failed'))
      UNION ALL SELECT 1 FROM bot_tool_calls WHERE turn_id IN (${members}) AND status='running'
      UNION ALL SELECT 1 FROM bot_approvals WHERE turn_id IN (${members}) AND (bot_id<>${bot} OR status='pending')
      UNION ALL SELECT 1 FROM bot_harness_turns h JOIN worker_commands c ON c.id=h.command_id JOIN workers w ON w.id=h.worker_id
        WHERE h.turn_id IN (${members}) AND (h.bot_id<>${bot} OR c.worker_id<>h.worker_id OR c.kind<>'runBotTurn'
          OR (w.owner_user_id IS NOT NULL AND w.owner_user_id<>${owner}) OR c.status IN ('pending','delivered'))
      UNION ALL SELECT 1 FROM connector_executions e JOIN bot_tool_calls c ON c.id=e.id
        WHERE c.turn_id IN (${members}) AND (e.owner_user_id<>${owner} OR e.bot_id IS NOT ${bot} OR e.status='running')
      UNION ALL SELECT 1 FROM bot_messages WHERE turn_id IN (${members}) AND bot_id<>${bot}
      LIMIT 1`;

    if (busy.length) return yield* Effect.fail(new Invalid("Part of this conversation still has unfinished work"));
  });
}

/** Keep turn/request identities, usage accounting and the origin of routines and delegated work.
 * Immutable conversation inputs are consumed only after the summary is ready, under the same writer reservation. */
export function clearResetHistory(sql: SqlClient.SqlClient, owner: string, bot: string, reset: string) {
  const members = sql`SELECT turn_id FROM bot_history_reset_turns WHERE reset_id=${reset}`;
  const calls = sql`SELECT id FROM bot_tool_calls WHERE turn_id IN (${members})`;

  return Effect.gen(function* () {
    const commands = yield* sql<{
      command_id: string;
    }>`SELECT command_id FROM bot_harness_turns WHERE turn_id IN (${members}) AND bot_id=${bot}`;

    // Read one command at a time: an old inline transcript can fill a context window.
    for (const { command_id: id } of commands) {
      const [row] = yield* sql<{
        payload: Uint8Array;
      }>`SELECT payload FROM worker_commands WHERE id=${id} AND length(payload)>0`;

      if (!row) continue;

      const usage = yield* Effect.try({
        try: () => botCommandUsage(row.payload),
        catch: () => new Invalid("The stored bot command could not be read"),
      });

      yield* sql`UPDATE worker_commands SET payload=x'',result=${usage ? JSON.stringify({ botUsage: usage }) : null},
        payload_pruned_at=${databaseNow(sql)} WHERE id=${id}`;
    }

    yield* sql`DELETE FROM bot_harness_events WHERE turn_id IN (${members})`;
    // Retain the terminal fence so a late journal frame is acknowledged without recreating raw events.
    yield* sql`UPDATE bot_harness_turns SET items='{}',text='',reason='',events_pruned_at=${databaseNow(sql)},
      outcome=coalesce(outcome,${TurnOutcome.INTERRUPTED}) WHERE turn_id IN (${members}) AND bot_id=${bot}`;
    yield* sql`DELETE FROM messenger_posts WHERE bot_call_id IN (${calls}) AND owner_user_id=${owner}`;
    yield* sql`DELETE FROM connector_executions WHERE id IN (${calls}) AND owner_user_id=${owner} AND bot_id=${bot}`;
    yield* sql`DELETE FROM bot_handoff_notes WHERE turn_id IN (${members}) AND bot_id=${bot}`;
    yield* sql`DELETE FROM bot_approvals WHERE turn_id IN (${members}) AND bot_id=${bot}`;

    // Thread return-route checks depend on this restriction, even after the watched work ends.
    // Routine and wakeup rows own their executable configuration. Keep only the identity of the call that created them.
    yield* sql`UPDATE bot_tool_calls SET status=CASE WHEN status='pending' THEN 'interrupted' ELSE status END,
      arguments=CASE WHEN tool->>'source'='platform' AND tool->>'name'='start_thread' THEN coalesce((
        SELECT json_object('vault_grant_id',th.settings->>'vaultGrantId','worker_id',th.worker_id)
        FROM threads th WHERE th.creation_request_id=bot_tool_calls.id AND th.owner_user_id=${owner}
         AND th.settings->>'browserOnly'=1 AND th.settings->>'vaultGrantId'=bot_tool_calls.arguments->>'vault_grant_id'
         AND th.worker_id=bot_tool_calls.arguments->>'worker_id'), '{}') ELSE '{}' END,tool=json_patch(json_object('source',tool->>'source','name',tool->>'name'),
        json_object('returnAuthority',tool->>'returnAuthority','ownerAccessRequired',tool->'ownerAccessRequired')),
      result=CASE WHEN result->>'completion'='unavailable' THEN '{"completion":"unavailable"}' END
      WHERE turn_id IN (${members})`;
    // A routine, trigger or thread callback can need proof of the owner's input long after the turn finished.
    yield* sql`UPDATE bot_messages AS m SET message_key='reset-origin',text='',mentions='[]',quotes='[]',
      reactions='[]',attachments='[]',error_code='',error_source='',messenger_label=NULL,messenger_body=NULL
      WHERE m.turn_id IN (${members}) AND m.bot_id=${bot} AND m.message_key='input'
        AND EXISTS(SELECT 1 FROM bot_tool_calls c WHERE c.turn_id=m.turn_id AND c.tool->>'source'='platform')`;
    yield* sql`DELETE FROM bot_messages WHERE turn_id IN (${members}) AND bot_id=${bot} AND message_key<>'reset-origin'`;
    // Detach uploads after their last published message disappears. The normal storage collector
    // honors current, legacy and rewound composer drafts and deduplicated bytes across owners.
    yield* sql`UPDATE attachments AS a SET bot_id=NULL,bot_turn_id=NULL,slack_file_id=NULL
      WHERE a.bot_turn_id IN (${members}) AND a.bot_id=${bot} AND a.owner_user_id=${owner}
        AND NOT EXISTS(SELECT 1 FROM messenger_outbound_files f WHERE f.attachment_id=a.id)
        AND a.id NOT IN (SELECT j.value->>'id' FROM bot_messages m JOIN json_each(m.attachments) j
          WHERE m.bot_id=${bot} AND j.type='object' AND j.value->>'id' IS NOT NULL)`;
    yield* sql`UPDATE bot_turns SET checkpoint=CASE WHEN checkpoint->>'ownerContext' IS NOT NULL
      THEN '{"ownerContext":true,"messages":[]}' ELSE '[]' END,input='' WHERE bot_id=${bot} AND id IN (${members})`;
  });
}
