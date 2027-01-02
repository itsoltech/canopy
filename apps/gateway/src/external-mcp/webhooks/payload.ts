import { withReadSnapshot } from "@canopy/db/sqlite-client";
import { parseObject } from "@canopy/domain/json";
import { publicMcpForm } from "@canopy/domain/questions";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { ownerModule } from "../../store/module-access.ts";
import { utf8Prefix } from "../../store/provider-history-summary.ts";
import type { ThreadRow } from "../../store/rows.ts";
import { databaseNow } from "../../store/storage-sql.ts";
import { externalText, permissionDetails, preview, questionDetails, toolIdentifier } from "../interaction-details.ts";

interface Delivery {
  id: string;
  event: string;
  timestamp: string;
  threadId: string;
  turnId: string | null;
  interactionId: string | null;
  archiveSeq: string | null;
}

type Thread = Pick<
  ThreadRow,
  "id" | "project_id" | "title" | "status" | "provider" | "cwd" | "worker_id" | "workspace_id"
> & {
  model: string;
};

interface Interaction {
  id: string;
  kind: "question" | "permission" | "elicitation";
  status: string;
  tool_name: string;
  request: string;
  origin: number;
}

/** Recheck visibility even for a retry whose body has already been saved. Archived threads remain readable. */
export function webhookThreadVisible(
  sql: SqlClient.SqlClient,
  ownerId: string | Statement.Fragment,
  threadId: string | Statement.Fragment,
) {
  return sql`EXISTS (
    SELECT 1 FROM threads visible
    JOIN projects project ON project.id=visible.project_id AND project.owner_user_id=visible.owner_user_id
    JOIN users owner ON owner.id=visible.owner_user_id AND owner.disabled_at IS NULL
    WHERE visible.id=${threadId} AND visible.owner_user_id=${ownerId}
      AND visible.deleted_at IS NULL AND visible.moved_to IS NULL AND visible.memory_audience=''
      AND project.archived_at IS NULL AND NOT project.config_deleted
      AND ${ownerModule(sql, sql`visible.owner_user_id`, "threads")})`;
}

function formDetails(request: string) {
  const form = publicMcpForm(parseObject(request));

  if (!form) return { summary: "Private MCP request", options: [] };
  const { properties, required } = form.requestedSchema;
  const requiredNames = new Set(required);

  const fields = Object.entries(properties).map(([name, field]) => ({
    prompt: preview(field.title || name, 120),
    type: field.type,
    required: requiredNames.has(name),
    ...(field.description && { description: preview(field.description, 500) }),
    options: (field.enum ?? field.items?.enum ?? []).map((label) => ({ label: preview(label, 120) })),
  }));

  return {
    summary: "MCP form",
    ...(form.message && { prompt: preview(form.message, 2_000) }),
    fields,
    options: fields.length === 1 ? fields[0]!.options : [],
  };
}

function interactionCard(row: Interaction) {
  const { id, kind, status } = row;
  const card = { id, kind, status };

  if (row.tool_name.endsWith("request_secret")) return { ...card, summary: "Private request", options: [] };

  if (kind === "permission") {
    const toolName = toolIdentifier(row.tool_name);
    const details = permissionDetails(row.tool_name, row.request);
    const operation = toolName || details.operation;

    return {
      ...card,
      ...(toolName && { toolName }),
      ...details,
      summary: operation ? "Permission to use " + operation : "Tool permission",
      options: [{ label: "Allow" }, { label: "Decline" }],
    };
  }

  if (kind === "elicitation") return { ...card, ...formDetails(row.request) };
  const details = questionDetails(row.request);
  const first = details.questions.find((q) => "question" in q);

  return {
    ...card,
    ...details,
    summary: first ? "Question" : "Private question",
    ...(first && { prompt: first.question }),
    options: first?.options ?? [],
  };
}

function interactions(sql: SqlClient.SqlClient, input: Delivery) {
  const origin = sql`q.id IS ${input.interactionId} AND q.turn_id IS ${input.turnId}`;
  const expired = sql`q.status='pending' AND q.expires_at<=${databaseNow(sql)}`;

  return sql<Interaction>`
    SELECT q.id, q.kind, q.tool_name, q.request, (${origin}) AS origin,
      CASE WHEN ${expired} THEN 'expired' ELSE q.status END AS status
    FROM interaction_requests q
    WHERE q.thread_id=${input.threadId}
      AND ((q.status='pending' AND (q.expires_at IS NULL OR q.expires_at>${databaseNow(sql)})) OR (${origin}))
      AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.id=q.turn_id AND (u.rewind_id IS NOT NULL OR u.withdrawn IS NOT NULL))
    ORDER BY q.created_at, q.id`;
}

function finalAnswer(sql: SqlClient.SqlClient, input: Delivery) {
  // thread_items retains complete assistant text, including when a client snapshot only gets a preview.
  // Never substitute a previous turn's result for a failure or an interaction without an answer.
  const archive = input.event === "thread.archived";

  return sql<{ answer: string }>`
    SELECT CASE WHEN json_type(i.content,'$.agentMessage.text')='text' THEN i.content->>'$.agentMessage.text' ELSE '' END AS answer
    FROM thread_items i JOIN turns u ON u.id=i.turn_id AND u.thread_id=i.thread_id
    WHERE i.thread_id=${input.threadId} ${archive ? sql`AND i.last_seq<=${input.archiveSeq}` : sql`AND i.turn_id=${input.turnId}`}
      AND u.rewind_id IS NULL AND u.withdrawn IS NULL AND u.input->'shellCommand' IS NULL
      AND i.type='agent_message' AND i.status='completed' AND i.parent_item_id IS NULL
      AND (i.content->>'$.agentMessage.phase'='final_answer' OR
        (u.status='completed' AND coalesce(i.content->>'$.agentMessage.phase','')=''))
    ORDER BY ${archive ? sql`` : sql`(i.content->>'$.agentMessage.phase'='final_answer') DESC,`}
      i.last_seq DESC LIMIT 1`;
}

function snapshot(sql: SqlClient.SqlClient, ownerId: string, input: Delivery) {
  return Effect.gen(function* () {
    const [thread] = yield* sql<Thread>`
      SELECT t.id,t.project_id,t.title,t.status,t.provider,t.cwd,t.worker_id,t.workspace_id,
        CASE WHEN json_type(t.settings,'$.model')='text' THEN t.settings->>'model' ELSE '' END AS model
      FROM threads t WHERE t.id=${input.threadId} AND ${webhookThreadVisible(sql, ownerId, sql`t.id`)}`;

    if (!thread) return;

    const [turn] = input.turnId
      ? yield* sql<{
          id: string;
          ordinal: number;
          status: string;
          trigger: string;
          startedAt: string | null;
          completedAt: string | null;
        }>`SELECT id, ordinal, status, trigger, started_at AS startedAt, completed_at AS completedAt
          FROM turns WHERE thread_id=${thread.id} AND id=${input.turnId} AND rewind_id IS NULL AND withdrawn IS NULL`
      : [];

    if (input.turnId && !turn) return;
    const cards = yield* interactions(sql, input);
    const [reply] = yield* finalAnswer(sql, input);

    return { thread, turn, cards, reply };
  });
}

export function webhookPayload(sql: SqlClient.SqlClient, ownerId: string, input: Delivery) {
  return Effect.gen(function* () {
    const state = yield* withReadSnapshot(sql, snapshot(sql, ownerId, input));

    if (!state) return;
    const { thread, turn, cards, reply } = state;
    const origin = cards.find((row) => row.origin);

    if (input.event === "interaction.created" && !origin) return;
    const pendingInteractions = cards.filter((row) => row.status === "pending").map(interactionCard);
    const text = externalText(reply?.answer ?? "");
    const finalMessage = utf8Prefix(text, 32 * 1024);

    return JSON.stringify({
      id: input.id,
      event: input.event,
      timestamp: input.timestamp,
      thread: {
        id: thread.id,
        projectId: thread.project_id,
        title: externalText(thread.title),
        status: thread.status,
        provider: thread.provider,
        model: externalText(thread.model),
        cwd: externalText(thread.cwd ?? ""),
        workerId: thread.worker_id ?? "",
        workspaceId: thread.workspace_id ?? "",
        hasPendingRequests: pendingInteractions.length > 0,
      },
      turn,
      finalMessage,
      ...(finalMessage !== text && { finalMessageTruncated: true }),
      ...(origin && { interactionId: origin.id, interaction: interactionCard(origin) }),
      pendingInteractions,
    });
  });
}
