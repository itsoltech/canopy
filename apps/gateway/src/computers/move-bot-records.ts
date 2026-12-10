import { create } from "@bufbuild/protobuf";
import { computerLink as link } from "@canopy/contracts";
import { exportBotComposer } from "./move-bot-composer.ts";
import { movedBotRecords } from "./move-validation.ts";
import { botRowsJson } from "./move-payload.ts";
import { moveRowObject, type MoveTable } from "./move-records.ts";
import type { ComputerStore } from "./store.ts";
import type { ComputerDialect } from "./storage.ts";

function records(d: ComputerDialect, table: MoveTable, where: string) {
  const aggregate = d.sqlite ? "json_group_array(json(row_data))" : "coalesce(json_agg(row_data),'[]')";

  return `(SELECT ${aggregate} FROM (SELECT ${moveRowObject(d, table, "r")} AS row_data FROM ${table} r ${where}) AS records)`;
}

/** One statement snapshots every part of the frozen bot, excluding private channel turns. */
async function exportBotRecords(store: ComputerStore, botId: string) {
  const privateTurn =
    "JOIN bot_turns t ON t.id=r.turn_id AND t.bot_id=r.bot_id WHERE r.bot_id=b.id AND t.conversation_id IS NULL";

  const [rows] = await store.dialectQuery(
    (d) => {
      const aggregate = d.sqlite ? "json_group_array" : "json_agg";
      const object = d.sqlite ? "json_object" : "json_build_object";

      return `SELECT ${moveRowObject(d, "bots", "b")} AS bot,
      ${d.sqlite ? records(d, "bot_history_resets", "WHERE r.bot_id=b.id AND r.lease_until IS NULL") : "'[]'::json"} AS history_resets,
      ${records(d, "bot_turns", "WHERE r.bot_id=b.id AND r.conversation_id IS NULL ORDER BY r.created_at,r.id")} AS turns,
      ${records(d, "bot_messages", privateTurn + " ORDER BY r.seq")} AS messages,
      ${records(d, "bot_tool_calls", "JOIN bot_turns t ON t.id=r.turn_id WHERE t.bot_id=b.id AND t.conversation_id IS NULL")} AS tool_calls,
      ${records(d, "bot_approvals", privateTurn)} AS approvals,
      ${records(d, "bot_handoff_notes", privateTurn)} AS handoff_notes,
      ${records(d, "bot_skills", "WHERE r.bot_id=b.id ORDER BY r.name")} AS skills,
      ${records(d, "bot_routines", "WHERE r.bot_id=b.id")} AS routines,
      ${records(d, "bot_wakeups", "JOIN bot_tool_calls c ON c.id=r.id JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=r.bot_id WHERE r.bot_id=b.id AND t.conversation_id IS NULL")} AS wakeups,
      (SELECT coalesce(${aggregate}(${object}('connector_type',a.connector_type,'name',a.name)), '[]') FROM connector_accounts a WHERE a.owner_user_id=b.owner_user_id
        AND (a.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=b.id))) AS grants,
      (SELECT coalesce(${aggregate}(${object}('name',s.name)), '[]') FROM bot_mcp_connections c JOIN bot_mcp_servers s ON s.id=c.server_id WHERE c.bot_id=b.id) AS mcp
      FROM bots b WHERE b.id=$1 AND b.owner_user_id=$2`;
    },
    [botId, store.owner],
    undefined,
    {
      json: [
        "bot",
        "history_resets",
        "turns",
        "messages",
        "tool_calls",
        "approvals",
        "handoff_notes",
        "skills",
        "routines",
        "wakeups",
        "grants",
        "mcp",
      ],
    },
  );

  if (!rows) throw new Error("bot disappeared during its move");

  return botRowsJson(JSON.stringify(rows));
}

/** The rows of a frozen bot. Connector grants and MCP servers stay here; their names tell the user what to connect again. */
export async function exportBot(store: ComputerStore, botId: string, sourceName: string, sourceNode = "") {
  const rows = await exportBotRecords(store, botId);

  const moved = create(link.BotMoveSchema, {
    sourceName,
    ...(await exportBotComposer(store, botId)),
  });

  moved.rowsJson = JSON.stringify(movedBotRecords(moved, rows, sourceNode));

  return moved;
}
