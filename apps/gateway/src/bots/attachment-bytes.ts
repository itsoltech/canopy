import type { FetchBlob } from "@canopy/contracts";
import { withReadSnapshot } from "@canopy/db/sqlite-client";
import { BOT_READ_ATTACHMENT_TOOL } from "@canopy/domain";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { channelTurnSource } from "../messengers/conversation-access.ts";
import { AttachmentStore } from "../store/attachments.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { ownerModule } from "../store/module-access.ts";
import { availableBotFile } from "./file-access.ts";
import { readableBotAttachment } from "./store-files.ts";
import { databaseNow } from "./storage.ts";

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));
const isSha256 = /^[0-9a-f]{64}$/;
const unavailable = () => new NotFound("attachment not found");

/** Authorize a bot fetch against the current input or an exact completed read_attachment call. */
export function workerBotAttachment(owner: string, workerId: string, request: FetchBlob) {
  const { botId, botTurnId, sha256 } = request;

  if (!isUuid(botId) || !isUuid(botTurnId) || !isSha256.test(sha256)) return Effect.fail(unavailable());

  return SqlClient.SqlClient.use((sql) =>
    withReadSnapshot(
      sql,
      Effect.gen(function* () {
        if (request.botToolCallId || request.attachmentId) yield* admitToolAttachment(sql, owner, workerId, request);
        else yield* admitCurrentAttachment(sql, owner, workerId, request);

        return (yield* AttachmentStore.use((store) => store.blob(sha256))).data;
      }),
    ),
  );
}

/** Hash-only workers can fetch current input and current Slack download results. */
function admitCurrentAttachment(sql: SqlClient.SqlClient, owner: string, workerId: string, request: FetchBlob) {
  return Effect.gen(function* () {
    const { botId, botTurnId, sha256 } = request;

    const rows = yield* sql`SELECT 1 FROM attachments a JOIN bots b ON b.id=a.bot_id
      JOIN bot_harness_turns h ON h.bot_id=b.id JOIN bot_turns t ON t.id=h.turn_id AND t.bot_id=b.id
      JOIN bot_turns current_turn ON current_turn.id=t.id
      JOIN workers w ON w.id=h.worker_id AND w.revoked_at IS NULL AND w.archived_at IS NULL
      WHERE a.bot_turn_id=t.id AND a.thread_id IS NULL AND a.sha256=${sha256} AND b.id=${botId}
        AND a.owner_user_id=${owner} AND b.owner_user_id=${owner} AND b.deleted_at IS NULL
        AND b.archived_at IS NULL AND b.moved_to IS NULL AND h.turn_id=${botTurnId} AND h.worker_id=${workerId}
        AND ${ownerModule(sql, owner, "bots")}
        AND coalesce(CAST(b.configuration->>'files' AS TEXT),'true') NOT IN ('0','false')
        AND (t.conversation_id IS NULL OR EXISTS (${channelTurnSource(sql, sql`current_turn.id`)}))
        AND ${availableBotFile(sql, false)}
        AND NOT EXISTS (SELECT 1 FROM bot_tool_calls c WHERE c.turn_id=a.bot_turn_id AND c.status='completed'
          AND c.tool->>'source'='platform' AND c.tool->>'name'=${PLUGIN_PROPOSAL_TOOL}
          AND c.result->>'status'='proposed' AND c.result->>'attachment_id'=CAST(a.id AS TEXT))
        AND h.outcome IS NULL AND t.status='running' AND t.lease_until>${databaseNow(sql)} LIMIT 1`;

    if (!rows.length) return yield* Effect.fail(unavailable());
  });
}

/** A completed call binds the ID to this turn. Its stored result never grants future access. */
function admitToolAttachment(sql: SqlClient.SqlClient, owner: string, workerId: string, request: FetchBlob) {
  return Effect.gen(function* () {
    const { botId, botTurnId, botToolCallId, attachmentId, sha256 } = request;

    if (!isUuid(attachmentId) || !isUuid(botToolCallId)) return yield* Effect.fail(unavailable());

    const [turn] = yield* sql<{ id: string; bot_id: string; lease_token: string }>`
      SELECT t.id,t.bot_id,t.lease_token FROM bot_harness_turns h
      JOIN bot_turns t ON t.id=h.turn_id AND t.bot_id=h.bot_id
      JOIN bot_tool_calls c ON c.turn_id=t.id
      JOIN workers w ON w.id=h.worker_id AND w.revoked_at IS NULL AND w.archived_at IS NULL
      WHERE h.worker_id=${workerId} AND h.bot_id=${botId} AND h.turn_id=${botTurnId} AND h.outcome IS NULL
        AND c.call_key=${botToolCallId} AND c.status='completed' AND c.tool->>'source'='platform'
        AND c.tool->>'name'=${BOT_READ_ATTACHMENT_TOOL}
        AND c.result->'canopy_attachment'->>'attachmentId'=${attachmentId}
        AND c.result->'canopy_attachment'->>'sha256'=${sha256}`;

    if (!turn) return yield* Effect.fail(unavailable());

    const file = yield* readableBotAttachment(owner, turn, attachmentId).pipe(
      Effect.catchIf(
        (error) => error instanceof Invalid,
        () => Effect.fail(unavailable()),
      ),
    );

    if (file.sha256 !== sha256) return yield* Effect.fail(unavailable());
  });
}
