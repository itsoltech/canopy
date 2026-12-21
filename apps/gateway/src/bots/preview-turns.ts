import { create, type JsonValue } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { isEntityId, NODE_REF_LENGTH, qualifyId, splitId } from "@canopy/domain/computers";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { provenBotRun } from "../messengers/private-bot-run.ts";
import { delegationStopped } from "../store/delegation-stop.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { directPreview } from "./direct-preview.ts";
import { privateThreadInputs } from "./private-thread-report.ts";
import { projectInBotScope, storedBotProjectIds } from "./project-scope.ts";
import { approvedComputer, approvedDesktopOption } from "./store-delegation.ts";
import { isSqlite, jsonRows, uuidSet } from "./storage.ts";
import type { BotRow } from "./types.ts";

const limit = 4;

interface Candidate {
  call_id: string;
  thread_id: string;
  turn_id: string;
  project_id: string;
}

function liveTarget(sql: SqlClient.SqlClient, owner: string) {
  return sql`th.owner_user_id=${owner} AND th.memory_audience='' AND th.archived_at IS NULL
    AND th.deleted_at IS NULL AND th.moved_to IS NULL AND th.rewind_pending_id IS NULL
    AND th.settings->>'vaultGrantId' IS NULL AND th.settings->>'vaultProfileId' IS NULL
    AND u.rewind_id IS NULL AND u.withdrawn IS NULL AND u.status IN ('running','queued')
    AND NOT ${delegationStopped(sql, sql`th.id`, sql`u.id`)} AND ${botThreadConnection(sql, owner)}`;
}

// The thread home confirms the exact incoming call, never just a thread's last turn or parent.
export function linkedPreviewTurns(sql: SqlClient.SqlClient, owner: string, ids: string[]) {
  return sql<Candidate>`SELECT th.id AS thread_id, u.id AS turn_id, th.project_id, r.call_id
    FROM threads th JOIN turns u ON u.thread_id=th.id
    JOIN computer_agent_calls r ON r.owner_user_id=th.owner_user_id AND r.target_id=th.id
      AND r.target_turn_id=u.id AND r.call_id=u.linked_call_id
    JOIN computer_peers peer ON peer.owner_user_id=r.owner_user_id AND peer.node_id=r.peer_node_id
    WHERE th.id IN (${uuidSet(sql, ids)}) AND ${liveTarget(sql, owner)}
      AND u.trigger='linked_agent' AND r.direction='incoming' AND r.actor_kind='bot' AND r.target_kind='thread'
      AND r.operation IN ('spawn','send') AND NOT r.detached AND r.target_steer_id IS NULL
      AND r.notify AND r.report_status='pending' AND NOT th.remote_parent_detached
      AND NOT EXISTS (SELECT 1 FROM turn_steers s WHERE s.turn_id=u.id AND s.thread_id=th.id
        AND s.status IN ('pending','accepted','delivered') AND (s.bot_call_id IS NOT NULL OR s.linked_call_id IS NOT NULL))
      AND th.remote_parent_kind='bot' AND th.remote_parent_ref=CAST(r.actor_id AS TEXT)||'~'||substr(r.peer_node_id,1,${NODE_REF_LENGTH})
    ORDER BY u.status DESC, u.ordinal, u.id DESC`.pipe(
    Effect.map((rows) =>
      rows.map((r) =>
        create(bots.LinkedBotPreviewTurnSchema, {
          threadId: r.thread_id,
          turnId: r.turn_id,
          projectId: r.project_id,
          callId: r.call_id,
        }),
      ),
    ),
  );
}

function localCandidates(sql: SqlClient.SqlClient, bot: BotRow) {
  return sql<Candidate>`SELECT th.id AS thread_id, u.id AS turn_id, th.project_id, w.call_id
    FROM bot_thread_watches w JOIN threads th ON th.id=w.target_thread_id
    JOIN turns u ON u.id=w.target_turn_id AND u.thread_id=th.id AND u.bot_call_id=w.call_id
    JOIN bot_started_threads started ON started.thread_id=th.id AND started.bot_id=w.bot_id
    JOIN bot_tool_calls original ON ${isSqlite(sql) ? sql`original.id` : sql`CAST(original.id AS TEXT)`}=th.creation_request_id
    JOIN bot_tool_calls c ON c.id=w.call_id
    WHERE w.bot_id=${bot.id} AND NOT w.delivered AND w.target_steer_id IS NULL AND u.trigger='bot'
      AND ${liveTarget(sql, bot.owner_user_id)}
      AND original.tool->>'source'='platform' AND original.tool->>'name'='start_thread'
      AND original.arguments->>'required_agent_tool' IN ('browser','desktop','device')
      AND original.arguments->>'vault_grant_id' IS NULL AND original.arguments->>'vault_profile_id' IS NULL
      AND NOT c.linked_remote AND c.result->>'thread_id'=CAST(th.id AS TEXT) AND c.result->>'turn_id'=CAST(u.id AS TEXT)
      AND (c.id=original.id OR (c.tool->>'name'='send_message' AND c.result->>'delivery'='queue'))
      AND (original.arguments->>'required_agent_tool'<>'desktop' OR
        (c.id=original.id AND c.arguments->>'worker_id'=CAST(th.worker_id AS TEXT)))
      AND (CAST(c.tool->'desktopShortcut' AS TEXT) IS DISTINCT FROM 'true' OR
        (c.id=original.id AND CAST(u.input->'desktopTask' AS TEXT)='true'
          AND lower(c.arguments->>'workspace_id')=CAST(th.workspace_id AS TEXT)
          AND EXISTS (SELECT 1 FROM projects p WHERE p.id=th.project_id AND p.kind='scratch' AND p.owner_user_id=th.owner_user_id)))
      AND ${privateThreadInputs(sql, sql`th.id`, sql`w.target_turn_id`, sql`w.bot_id`)}
    ORDER BY u.status DESC, u.ordinal, u.id DESC`;
}

function remoteCandidates(sql: SqlClient.SqlClient, bot: BotRow, turns: bots.LinkedBotPreviewTurn[]) {
  return Effect.gen(function* () {
    const byCall = new Map<string, bots.LinkedBotPreviewTurn>();

    for (const turn of turns) {
      if (isEntityId(turn.callId) && isEntityId(turn.turnId) && splitId(turn.turnId).node === splitId(turn.callId).node)
        byCall.set(turn.callId, turn);
    }

    if (!byCall.size) return [];
    const ids = [...byCall.keys()].map((id) => splitId(id).id);

    const rows = yield* sql<{ peer_node_id: string; call_id: string; target_id: string; turn_id: string }>`
      SELECT r.peer_node_id,r.call_id,r.target_id,r.result->>'turn_id' AS turn_id
      FROM computer_agent_calls r JOIN bot_tool_calls c ON c.id=r.call_id
      JOIN computer_agent_calls parent ON parent.owner_user_id=r.owner_user_id AND parent.peer_node_id=r.peer_node_id
        AND parent.target_id=r.target_id AND parent.actor_id=r.actor_id AND parent.direction='outgoing'
        AND parent.actor_kind='bot' AND parent.target_kind='thread' AND parent.operation='spawn'
        AND parent.parent_link AND NOT parent.detached
      JOIN bot_tool_calls original ON original.id=parent.call_id
      JOIN computer_peers peer ON peer.owner_user_id=r.owner_user_id AND peer.node_id=r.peer_node_id
      WHERE r.owner_user_id=${bot.owner_user_id} AND r.actor_id=${bot.id} AND r.call_id IN (${uuidSet(sql, ids)})
        AND r.direction='outgoing' AND r.actor_kind='bot' AND r.target_kind='thread' AND NOT r.detached
        AND r.operation IN ('spawn','send') AND r.report_status<>'dropped' AND c.linked_remote
        AND original.arguments->>'required_agent_tool' IN ('browser','desktop','device')
        AND (original.arguments->>'required_agent_tool'<>'desktop' OR
          (r.operation='spawn' AND c.id=parent.call_id AND c.arguments->>'worker_id' LIKE ('%~'||substr(r.peer_node_id,1,${NODE_REF_LENGTH}))))
        AND original.arguments->>'vault_grant_id' IS NULL AND original.arguments->>'vault_profile_id' IS NULL
        AND c.result->>'thread_id'=r.result->>'thread_id' AND c.result->>'turn_id'=r.result->>'turn_id'
        AND ${botThreadConnection(sql, bot.owner_user_id)}
      `;

    const result = new Map<string, Candidate>();

    for (const r of rows) {
      const t = byCall.get(qualifyId(r.call_id, r.peer_node_id));

      if (t && t.threadId === qualifyId(r.target_id, r.peer_node_id) && t.turnId === r.turn_id)
        result.set(t.callId, { call_id: r.call_id, thread_id: t.threadId, turn_id: t.turnId, project_id: t.projectId });
    }

    // Retain the thread home's ordering, with a running turn ahead of any queued follow-ups.
    return [...byCall.keys()].flatMap((id) => result.get(id) ?? []);
  });
}

/** Only traverse the private input chain when there is still a live automation task. */
export function previewTurns(sql: SqlClient.SqlClient, bot: BotRow, remote: bots.LinkedBotPreviewTurn[]) {
  return Effect.gen(function* () {
    if (bot.archived_at || bot.moved_to || bot.deleted_at) return [];
    const previews = new Map<string, bots.BotPreviewTurn>();
    const direct = yield* directPreview(sql, bot.owner_user_id, bot.id);

    if (direct)
      previews.set(
        "",
        create(bots.BotPreviewTurnSchema, {
          turnId: direct.turnId,
          directTool: direct.kind,
          desktopComputer: direct.computer,
          desktopWorkerId: direct.worker,
          desktopApp: direct.label,
        }),
      );

    const scope = storedBotProjectIds(bot.configuration);

    const candidates = [...(yield* localCandidates(sql, bot)), ...(yield* remoteCandidates(sql, bot, remote))];

    if (!candidates.length) return [...previews.values()];

    const calls = uuidSet(
      sql,
      candidates.map((r) => r.call_id),
    );

    const sources = yield* sql<{ id: string; desktop: JsonValue | null; shortcut: boolean | number }>`
      SELECT c.id, ${approvedDesktopOption(sql)} AS desktop,
        (CAST(c.tool->'desktopShortcut' AS TEXT)='true' AND c.arguments->>'project_id'='scratch') AS shortcut
      FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id
      WHERE c.id IN (${calls}) AND t.bot_id=${bot.id}
        AND t.status IN ('running','waiting','completed') AND t.routine_id IS NULL
        AND c.status='completed' AND c.tool->>'source'='platform' AND c.tool->>'name' IN ('start_thread','send_message')
        AND c.arguments->>'vault_grant_id' IS NULL AND c.arguments->>'vault_profile_id' IS NULL
        AND coalesce(c.tool->>'returnAuthority','')<>'owner' AND coalesce(c.result->>'completion','')<>'unavailable'
        AND ${provenBotRun(sql, undefined, "chat")}`.pipe(jsonRows(sql, "desktop"));

    const allowed = new Map(sources.map((r) => [r.id, r]));

    for (const { call_id, thread_id, turn_id, project_id } of candidates) {
      const source = allowed.get(call_id);

      if (!source || previews.has(thread_id)) continue;

      // Older Desktop shortcuts approved one scratch thread without extending the bot's project scope.
      if (!projectInBotScope(scope, project_id) && !(source.shortcut && source.desktop)) continue;
      previews.set(
        thread_id,
        create(bots.BotPreviewTurnSchema, {
          threadId: thread_id,
          turnId: turn_id,
          desktopComputer: approvedComputer(source.desktop),
        }),
      );

      if (previews.size === limit) break;
    }

    return [...previews.values()];
  });
}
