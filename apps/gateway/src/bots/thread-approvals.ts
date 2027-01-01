import { SSH_SHELL } from "../store/ssh-permission.ts";
import { jsonRows, uuidSet } from "./storage.ts";
import { desktopCardDescription } from "../store/desktop-answer.ts";
import { DESKTOP_BACKGROUND_PERMISSION, ownerDesktopPermission } from "../store/desktop-consent.ts";
import { linkedPreviewTurns } from "./preview-turns.ts";
import { botStartedTurn } from "../store/bot-started-turn.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { bots } from "@canopy/contracts";
import { Effect, Match, Schema } from "effect";
import { Invalid } from "../store/store.ts";
import type { SqlClient } from "effect/sql";
import type { InteractionRow } from "../store/rows.ts";
import { approvalFields } from "./approval-fields.ts";
import { isJsonObject } from "./json.ts";

interface ThreadApprovalRow extends InteractionRow {
  bot_id: string;
  title: string;
  thread_turn_started_by_bot: boolean | number;
  allowed_by_bot_rule: JsonValue | null;
}

function permissionDetails(r: ThreadApprovalRow) {
  if (!ownerDesktopPermission(r.tool_name))
    return {
      prompt: `Needs approval · ${r.tool_name || "Using a tool"} in “${r.title}”`,
      fields: isJsonObject(r.request) ? approvalFields(r.request) : [],
    };

  const description =
    desktopCardDescription(r) ?? "Canopy couldn’t read the request details. Open the thread to review it.";

  const title =
    r.tool_name === DESKTOP_BACKGROUND_PERMISSION
      ? "Allow one background action?"
      : "Allow control of an app as administrator?";

  return {
    prompt: `Needs approval · ${title}\n${description}`,
    fields: [{ label: "Action", value: description }, ...(r.title ? [{ label: "Thread", value: r.title }] : [])],
  };
}

/** A view of the original request. It has no independent answer/status row. */
const view = (r: ThreadApprovalRow) =>
  create(bots.BotApprovalSchema, {
    id: r.id,
    requestId: r.id,
    botId: r.bot_id,
    threadId: r.thread_id,
    turnId: r.turn_id ?? "",
    threadTurnStartedByBot: Boolean(r.thread_turn_started_by_bot),
    kind: "approval",
    ...permissionDetails(r),
    status: threadApprovalStatus(r.status),
    createdAt: timestampFromDate(new Date(r.created_at)),
    expiresAt: r.expires_at ? timestampFromDate(new Date(r.expires_at)) : undefined,
    allowedByRule: r.allowed_by_bot_rule ? fromJson(bots.BotApprovalRuleSchema, r.allowed_by_bot_rule) : undefined,
  });

export const threadApprovalStatus = (status: string) =>
  Match.value(status).pipe(
    Match.when("pending", () => "pending"),
    Match.when("allowed", () => "approved"),
    Match.when("expired", () => "expired"),
    Match.orElse(() => "discarded"),
  );

export function botThreadApprovals(sql: SqlClient.SqlClient) {
  const origin = sql.literal(botStartedTurn());

  const rows = (user: string, botId: string, pending = false) =>
    sql<ThreadApprovalRow>`
    SELECT q.*, s.bot_id, t.title, ${origin} AS thread_turn_started_by_bot FROM bot_started_threads s
    JOIN bots b ON b.id = s.bot_id JOIN threads t ON t.id = s.thread_id
    JOIN interaction_requests q ON q.thread_id = t.id
    LEFT JOIN turns u ON u.id = q.turn_id AND u.thread_id = q.thread_id
    WHERE b.owner_user_id = ${user} AND t.owner_user_id = b.owner_user_id
      AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL
      AND ${botThreadConnection(sql, user)} AND q.kind = 'permission' AND q.tool_name <> ${SSH_SHELL} AND (${botId} = '' OR CAST(b.id AS TEXT) = ${botId})
      AND (NOT ${pending} OR q.status = 'pending') ORDER BY q.created_at, q.id`.pipe(
      jsonRows(sql, "request", "allowed_by_bot_rule"),
    );

  const pendingThreadApprovals = (user: string, request: bots.ListThreadApprovalsRequest) =>
    Effect.gen(function* () {
      const ids = [request.threadId, ...request.otherThreadIds];

      if (ids.length > 512 || ids.some((id) => !Schema.is(Schema.String.check(Schema.isUUID()))(id)))
        return yield* Effect.fail(new Invalid("Choose up to 512 threads on one computer."));

      const pending =
        yield* sql<ThreadApprovalRow>`SELECT q.*, '' AS bot_id, t.title, ${origin} AS thread_turn_started_by_bot FROM interaction_requests q
          JOIN threads t ON t.id = q.thread_id JOIN turns u ON u.id = q.turn_id AND u.thread_id = q.thread_id
          WHERE t.id IN (${uuidSet(sql, ids)}) AND t.owner_user_id = ${user} AND ${botThreadConnection(sql, user)}
          AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
          AND q.kind = 'permission' AND q.tool_name <> ${SSH_SHELL} AND q.status = 'pending' AND u.status IN ('running', 'queued', 'waiting')
          ORDER BY q.created_at, q.id`.pipe(jsonRows(sql, "request", "allowed_by_bot_rule"));

      return pending.map(view);
    });

  return {
    threadApprovals: (user: string, botId: string, pending = false) =>
      rows(user, botId, pending).pipe(Effect.map((r) => r.map(view))),
    threadApproval: (user: string, requestId: string) =>
      sql<ThreadApprovalRow>`SELECT q.*, '' AS bot_id, t.title, ${origin} AS thread_turn_started_by_bot FROM interaction_requests q
        JOIN threads t ON t.id = q.thread_id LEFT JOIN turns u ON u.id = q.turn_id AND u.thread_id = q.thread_id
        WHERE q.id = ${requestId}
          AND t.owner_user_id = ${user} AND q.kind = 'permission' AND q.tool_name <> ${SSH_SHELL}`.pipe(
        jsonRows(sql, "request", "allowed_by_bot_rule"),
        Effect.map((r) => (r[0] ? view(r[0]) : undefined)),
      ),
    pendingThreadApprovals,
    threadControls: (user: string, request: bots.ListThreadApprovalsRequest) =>
      Effect.gen(function* () {
        const approvals = yield* pendingThreadApprovals(user, request);

        return create(bots.ListThreadApprovalsResponseSchema, {
          approvals,
          previewTurns: request.includePreviewTurns
            ? yield* linkedPreviewTurns(sql, user, [request.threadId, ...request.otherThreadIds])
            : [],
        });
      }),
  };
}
