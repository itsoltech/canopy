import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { requireBotAutomation, type AutomationKind } from "./automation-approval.ts";
import { directCard, requireDirectDesktop } from "./desktop-approval.ts";
import { approvedComputer } from "./store-delegation.ts";
import { databaseNow, jsonRows } from "./storage.ts";

interface LastAction {
  turnId: string;
  worker: string;
  kind: "" | AutomationKind;
  previousScopeId: string | null;
  operation: string;
  platform: string;
  deviceId: string;
  app: string;
  windowId: string;
}

/** Select before checking the grant. A closed or revoked target must never reveal an older session. */
function previewTarget(sql: SqlClient.SqlClient, owner: string, botId: string, turnId?: string) {
  return Effect.gen(function* () {
    // Native arguments are private. End the previous preview scope instead of reusing its app or window.
    const [target] = yield* sql<LastAction>`
      WITH actions AS (
        SELECT c.id, t.id AS turn_id, c.arguments->>'worker_id' AS worker,
          CASE WHEN c.tool->>'name'='use_desktop' THEN '' ELSE c.result->>'automation' END AS kind,
          c.arguments->>'platform' AS platform, c.arguments->>'device_id' AS device_id,
          c.arguments->>'operation' AS operation,
          c.arguments->>'app' AS app, c.arguments->>'window_id' AS window_id
        FROM bots b JOIN bot_turns t ON t.bot_id=b.id JOIN bot_tool_calls c ON c.turn_id=t.id
        WHERE b.id=${botId} AND b.owner_user_id=${owner}
          AND t.status='running' AND t.lease_until>${databaseNow(sql)}
          ${turnId ? sql`AND t.id=${turnId}` : sql``}
          AND c.status='completed' AND c.tool->>'source'='platform'
          AND c.result->>'operation'=c.arguments->>'operation' AND (
            (c.tool->>'name'='use_desktop' AND CAST(c.result->'desktop' AS TEXT)='true') OR
            (c.tool->>'name'='use_browser' AND c.result->>'automation'='browser') OR
            (c.tool->>'name'='use_device' AND c.result->>'automation'='device'))
      ), latest AS (SELECT * FROM actions ORDER BY id DESC LIMIT 1)
      SELECT l.turn_id AS "turnId", l.worker, l.kind, l.operation,
        coalesce(l.platform,'') AS platform, coalesce(l.device_id,'') AS "deviceId",
        (SELECT id FROM actions WHERE turn_id=l.turn_id
          AND (kind<>l.kind OR worker<>l.worker OR operation IN ('close','mcp','catalog')
            OR (l.kind='device' AND (platform<>l.platform OR device_id<>l.device_id)))
          ORDER BY id DESC LIMIT 1) AS "previousScopeId",
        coalesce(a.app,'') AS app, coalesce(a.window_id,'') AS "windowId"
      FROM latest l LEFT JOIN actions a ON l.kind='' AND a.kind='' AND a.worker=l.worker AND a.operation<>'close'
        AND a.id=(SELECT id FROM actions WHERE turn_id=l.turn_id
          AND (kind<>'' OR worker<>l.worker OR operation NOT IN ('click','type','fill')) ORDER BY id DESC LIMIT 1)`;

    if (!target?.worker) return;
    const { kind, worker, turnId: turn, previousScopeId } = target;

    if (kind) {
      const platform = kind === "device" ? target.platform : "";
      const deviceId = kind === "device" ? target.deviceId : "";
      const grant = yield* requireBotAutomation(sql, owner, botId, turn, kind, worker, platform, deviceId);

      return {
        ...grant,
        kind,
        previousScopeId,
        turnId: turn,
        worker,
        platform,
        deviceId,
        windowId: "",
        label: target.operation === "close" ? "" : grant.label,
      };
    }

    const { revision } = yield* requireDirectDesktop(sql, owner, botId, turn, worker);

    return {
      kind,
      previousScopeId,
      turnId: turn,
      worker,
      revision,
      session: `bot-${turn}`,
      label: target.app,
      windowId: target.windowId,
      platform: "",
      deviceId: "",
    };
  }).pipe(
    // A withdrawn grant removes the live controls without breaking the conversation.
    Effect.catchIf(
      (error) => error instanceof Invalid,
      () => Effect.succeed(undefined),
    ),
  );
}

export function directPreview(sql: SqlClient.SqlClient, owner: string, botId: string) {
  return Effect.gen(function* () {
    const target = yield* previewTarget(sql, owner, botId);

    if (!target) return;

    if (target.kind) return target;
    const card = yield* directCard(sql, botId, target.turnId, target.worker);

    if (card?.status !== "approved") return;

    const [option] = yield* sql<{ desktop: JsonValue }>`SELECT rule_options->0 AS desktop
      FROM bot_approvals WHERE id=${card.id} AND bot_id=${botId} AND turn_id=${target.turnId}`.pipe(
      jsonRows(sql, "desktop"),
    );

    if (!option) return;

    return { ...target, computer: approvedComputer(option.desktop) };
  });
}

export function readDirectPreview(owner: string, botId: string, turnId: string) {
  return SqlClient.SqlClient.use((sql) => sql.withTransaction(previewTarget(sql, owner, botId, turnId)));
}
