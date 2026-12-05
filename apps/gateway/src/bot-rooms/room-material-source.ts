import {
  roomConnectorGrant,
  roomTurnOrigin,
  roomReceiptAudience,
  type RoomAudience,
} from "./room-material-audience.ts";
import { SLACK_POST_ACTION } from "../connectors/slack-post-action.ts";
import { SLACK_DOWNLOAD_ACTION } from "../connectors/slack-download-tool.ts";
import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { JsonObject } from "@canopy/domain";
import { sourceOperationReceipt } from "../bots/store-operations.ts";
import { projectInBotScope, storedBotProjectIds } from "../bots/project-scope.ts";
import { jsonRows } from "../bots/storage.ts";
import { operationFiles } from "../bots/operation-visibility.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { Invalid } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";

export interface RoomMaterialSelector {
  attachmentId?: string | undefined;
  operationId?: string | undefined;
  fields?: readonly string[] | undefined;
  sourceRevision?: string | undefined;
}

export const materialUnavailable = () => new Invalid("This material is unavailable to the room.");

const fieldNames = new Set([
  "tool",
  "outcome",
  "call_status",
  "observed_at",
  "approval",
  "report",
  "target_turn_status",
  "delivery",
  "run_at",
  "cancelled",
]);

function roomAudience(sql: SqlClient.SqlClient, owner: string, room: string, epoch: number) {
  return Effect.gen(function* () {
    const [active] = yield* sql<{
      project_id: string;
    }>`SELECT r.project_id FROM bot_rooms r JOIN projects p ON p.id=r.project_id
      WHERE r.id=${room} AND r.owner_user_id=${owner} AND p.owner_user_id=r.owner_user_id AND r.epoch=${epoch}
        AND NOT r.archived AND p.kind='project' AND NOT p.config_deleted AND p.archived_at IS NULL AND ${botThreadConnection(sql, owner)}`;

    if (!active) return undefined;

    const members = yield* sql<{ configuration: JsonObject | null }>`SELECT b.configuration FROM bot_room_members m
      LEFT JOIN bots b ON b.id=m.bot_id AND b.owner_user_id=${owner} AND b.deleted_at IS NULL
        AND b.archived_at IS NULL AND b.moved_to IS NULL WHERE m.room_id=${room} AND m.epoch=${epoch}`.pipe(
      jsonRows(sql, "configuration"),
    );

    if (
      !members.length ||
      !members.every(
        (m) => m.configuration && projectInBotScope(storedBotProjectIds(m.configuration), active.project_id),
      )
    )
      return undefined;

    return {
      owner,
      room,
      epoch,
      project: active.project_id,
      files: members.every(
        (m) => m.configuration && m.configuration["files"] !== false && m.configuration["files"] !== "false",
      ),
    };
  });
}

function attachmentSource(sql: SqlClient.SqlClient, target: RoomAudience, id: string) {
  const { owner, project } = target;

  return Effect.gen(function* () {
    const [file] = yield* sql<{
      name: string;
      mime_type: string;
      size: number;
      sha256: string;
      thread_id: string | null;
      turn_id: string | null;
      bot_id: string | null;
      bot_turn_id: string | null;
    }>`SELECT a.name,a.mime_type,a.size_bytes AS size,a.sha256,a.thread_id,a.turn_id,a.bot_id,a.bot_turn_id
      FROM attachments a JOIN blobs blob ON blob.sha256=a.sha256 AND blob.data IS NOT NULL AND blob.size_bytes=a.size_bytes
      WHERE a.id=${id} AND a.owner_user_id=${owner} AND (a.thread_id IS NULL OR EXISTS(
        SELECT 1 FROM threads th JOIN turns u ON u.thread_id=th.id WHERE th.id=a.thread_id AND u.id=a.turn_id
          AND th.owner_user_id=${owner} AND th.project_id=${project} AND th.archived_at IS NULL AND th.deleted_at IS NULL
          AND th.moved_to IS NULL AND th.rewind_pending_id IS NULL AND u.rewind_id IS NULL AND th.memory_audience=''))`;

    if (!file) return undefined;

    if (file.bot_id && file.bot_turn_id) {
      const bound = { id: file.bot_turn_id, bot_id: file.bot_id };

      const [visible] =
        yield* sql`SELECT 1 FROM bots b JOIN bot_turns t ON t.bot_id=b.id JOIN attachments a ON a.bot_turn_id=t.id AND a.bot_id=b.id
        WHERE t.id=${file.bot_turn_id} AND a.id=${id} AND b.id=${file.bot_id} AND b.owner_user_id=${owner}
        AND ${roomTurnOrigin(sql, target)} AND (a.slack_file_id IS NULL OR EXISTS (
          SELECT 1 FROM connector_executions x JOIN bot_tool_calls c ON c.id=x.id AND c.turn_id=t.id
          JOIN connector_accounts account ON account.id=x.account_id AND account.connector_type='slack' AND account.auth_kind='oauth'
          WHERE x.owner_user_id=${owner} AND x.bot_id=b.id AND x.tool=${SLACK_DOWNLOAD_ACTION} AND x.status='completed'
            AND c.status='completed' AND c.tool->>'serverId'=x.account_id AND c.tool->>'remoteName'=x.tool
            AND c.arguments->>'file_id'=a.slack_file_id AND x.result->'canopy_attachment'->>'attachmentId'=a.id
            AND ${roomConnectorGrant(sql, target, sql`x.account_id`)} )
          OR EXISTS (SELECT 1 FROM bot_channel_conversations conv JOIN bot_channel_routes route ON route.id=conv.route_id
            JOIN messenger_accounts ma ON ma.id=route.account_id JOIN bot_channel_inputs i ON i.conversation_id=conv.id AND i.turn_id=t.id
            JOIN bot_channel_messages msg ON msg.input_id=i.id AND msg.conversation_id=conv.id
            WHERE conv.id=t.conversation_id AND i.status='applied' AND msg.state='consumed' AND NOT msg.deleted
              AND a.slack_file_id IN (SELECT value FROM json_each(msg.slack_file_ids))
              AND ${roomConnectorGrant(sql, target, sql`ma.connector_account_id`)}))
        AND b.archived_at IS NULL AND b.deleted_at IS NULL AND b.moved_to IS NULL AND ${id} IN (${operationFiles(sql, owner, bound)})
        AND (b.history_generation='' OR EXISTS (SELECT 1 FROM bot_messages m JOIN bot_messages s ON s.bot_id=m.bot_id
          WHERE s.turn_id=b.history_generation AND s.message_key='summary' AND m.bot_id=b.id AND m.turn_id=${file.bot_turn_id} AND m.seq>=s.seq))`;

      if (!visible) return undefined;
    }

    const preview = { name: file.name, mime_type: file.mime_type, size_bytes: file.size };

    return { label: file.name, preview, binding: JSON.stringify(file) };
  });
}

/** Forwarding and read receipts carry their underlying file authorities, even when only their outcome is selected. */
function receiptAttachmentIds(sql: SqlClient.SqlClient, operation: string) {
  return sql<{
    id: string;
  }>`SELECT c.arguments->>'attachment_id' AS id FROM bot_tool_calls c WHERE c.id=${operation} AND c.tool->>'name'='read_attachment'
    UNION SELECT c.result->>'attachment_id' FROM bot_tool_calls c WHERE c.id=${operation} AND c.tool->>'name'='send_attachment'
    UNION SELECT ref.value FROM bot_tool_calls c,json_each(c.arguments,'$.attachment_ids') ref WHERE c.id=${operation}
      AND (c.tool->>'source'='platform' OR c.tool->>'remoteName'=${SLACK_POST_ACTION})
    UNION SELECT f.attachment_id FROM messenger_outbound o JOIN messenger_outbound_files f ON f.turn_id=o.turn_id WHERE o.id=${operation}`;
}

function receiptSource(sql: SqlClient.SqlClient, target: RoomAudience, id: string, fields: readonly string[]) {
  return Effect.gen(function* () {
    const { owner } = target;

    const [source] = yield* sql<{
      id: string;
      bot_id: string;
    }>`SELECT t.id,t.bot_id FROM bot_turns t JOIN bots b ON b.id=t.bot_id
      LEFT JOIN bot_tool_calls c ON c.turn_id=t.id AND c.id=${id}
      WHERE t.id IN (SELECT turn_id FROM bot_tool_calls WHERE id=${id} UNION ALL SELECT turn_id FROM messenger_outbound WHERE id=${id})
        AND b.owner_user_id=${owner}
        AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
        AND ${roomReceiptAudience(sql, target)}`;

    if (!source) return undefined;
    const receipt = yield* sourceOperationReceipt(sql, owner, source, id);

    if (!receipt) return undefined;

    for (const file of yield* receiptAttachmentIds(sql, id)) {
      if (!target.files || !file.id || !(yield* attachmentSource(sql, target, file.id))) return undefined;
    }

    const values: Readonly<Record<string, string | boolean | undefined>> = receipt;
    const preview = Object.fromEntries(fields.map((field) => [field, values[field] ?? null]));

    return { label: "Operation receipt", preview, binding: JSON.stringify(receipt) };
  });
}

/** Recompute the audience and source each time. Only the owner's allowlisted field selection can leave here. */
export function resolveRoomMaterial(
  sql: SqlClient.SqlClient,
  owner: string,
  room: string,
  epoch: number,
  selector: RoomMaterialSelector,
) {
  return Effect.gen(function* () {
    const sourceId = (selector.attachmentId ?? selector.operationId ?? "").toLowerCase();
    const fields = [...(selector.fields ?? [])].sort();
    const file = selector.attachmentId !== undefined;

    if (
      !isUuid(sourceId) ||
      file === (selector.operationId !== undefined) ||
      (file
        ? fields.length !== 0
        : !fields.length || fields.length !== new Set(fields).size || fields.some((f) => !fieldNames.has(f)))
    )
      return undefined;
    const audience = yield* roomAudience(sql, owner, room, epoch);

    if (!audience || (file && !audience.files)) return undefined;

    const source = file
      ? yield* attachmentSource(sql, audience, sourceId)
      : yield* receiptSource(sql, audience, sourceId, fields);

    if (!source) return undefined;

    const kind = file ? ("attachment" as const) : ("operation" as const);

    const sourceRevision = createHash("sha256")
      .update(JSON.stringify([owner, room, epoch, kind, sourceId, fields, source.binding]))
      .digest("hex");

    return { kind, sourceId, fields, sourceRevision, label: source.label, preview: source.preview };
  });
}
