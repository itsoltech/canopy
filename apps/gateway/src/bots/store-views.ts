import { automationNotice } from "./automation-approval.ts";
import { desktopAccessNotice, desktopComputer, directDesktopNotice } from "./desktop-approval.ts";
import { browserHandoffKey } from "./browser-handoff-receipt.ts";
import { isUuid } from "../store/uuid.ts";
import { isSqlite, jsonObjectFunction, uuidSet, messageRows } from "./storage.ts";
import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { bots, ui } from "@canopy/contracts";
import { type JsonObject } from "@canopy/domain";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/store.ts";
import { toUiQuote, type StoredQuote } from "../store/quotes.ts";
import { storedMentions } from "./mentions.ts";
import { approvalFields, threadSharingNotice } from "./approval-fields.ts";
import type { BotRow } from "./types.ts";
import { decodedRules } from "./store-rules.ts";
import { toUiAttachment, type StoredAttachment } from "../store/attachments.ts";
import { CONNECTOR_SETUP_EVENT, THEME_PROPOSAL_EVENT } from "../messengers/bot-activity.ts";
import { storedBotQuestions } from "./ask-user.ts";
import { botConfiguration } from "./configuration.ts";
import { threadReplyExcerpt } from "./thread-notice.ts";

export interface WakeupRow {
  id: string;
  prompt: string;
  run_at: Date;
  cancelled: boolean;
  delivered: boolean;
}

export interface MessageRow {
  attachments: StoredAttachment[];
  id: string;
  seq: bigint;
  message_seq?: string;
  bot_id: string;
  sender_id: string;
  recipient_id: string;
  kind: string;
  text: string;
  exchange_id: string | null;
  created_at: Date;
  message_key?: string;
  messenger_label?: string | null;
  messenger_post?: bots.BotMessengerPost | undefined;
  messenger_body?: string | null;
  plugin_proposal_file?: Pick<StoredAttachment, "id" | "name" | "mimeType" | "kind" | "sizeBytes" | "sha256"> | null;
  thread_report?: string | null;
  answered_question_id?: string | null;
  turn_status?: string;
  routine_activity?: boolean;
  error_code?: string;
  error_source?: string;
  setting_changes?: bots.BotSettingChange[];
  mentions: JsonValue[];
  quotes: StoredQuote[];
  reactions: string[];
}

export interface ApprovalRow {
  rule_options?: JsonValue[];
  allowed_by_rule?: JsonValue | null;
  expires_at?: Date | null;
  id: string;
  bot_id: string;
  turn_id: string;
  kind: string;
  prompt: string;
  status: string;
  answer: string;
  created_at: Date;
  options?: unknown;
  source_context?: string | null;
  proposed_bot: JsonValue | null;
  routine_title?: string;
  routine_kind?: string | null;
  arguments?: JsonObject;
  prompt_field?: string | null;
  restricted_thread_id?: string | null;
  parked?: boolean;
  note?: string;
}

export { botConfiguration };

function botConfigurationView(value: JsonValue) {
  const configuration = botConfiguration({ configuration: value });
  configuration.trustedRunPermissions ??= false;
  configuration.projectScope ??= create(bots.BotProjectScopeSchema, { allProjects: true });

  return configuration;
}

export const botView = (row: BotRow) =>
  create(bots.BotSchema, {
    id: row.id,
    historyGeneration: row.history_generation ?? "",
    configuration: botConfigurationView(row.configuration),
    createdAt: timestampFromDate(new Date(row.created_at)),
    updatedAt: timestampFromDate(new Date(row.updated_at)),
    archived: Boolean(row.archived_at),
    createdByBotId: row.created_by_bot_id ?? "",
    createdByBotName: row.created_by_bot_name,
    ownerUserId: row.owner_user_id,
    lastReadSeq: BigInt(row.last_read_seq),
    unreadCount: Number(row.unread_count ?? 0),
    movedFromName: row.move_notes?.from_name ?? "",
    reconnect: row.move_reconnect ?? [],
  });

/** A bot moved from a linked computer: its accounts and MCP servers not connected here yet (docs/linked-computers.md, stage 8). */
export function botSelect(sql: SqlClient.SqlClient) {
  const sources = isSqlite(sql)
    ? sql`SELECT r.value AS label FROM json_each(b.move_notes, '$.reconnect') r`
    : sql`SELECT r AS label FROM jsonb_array_elements_text(coalesce(b.move_notes->'reconnect','[]'::jsonb)) r`;

  const aggregate = isSqlite(sql) ? sql`json_group_array(label)` : sql`coalesce(jsonb_agg(label), '[]'::jsonb)`;

  return sql`b.*, CAST(b.revision AS TEXT) AS revision, CAST(b.last_read_seq AS TEXT) AS last_read_seq,
    (SELECT count(*) FROM bot_messages m WHERE m.bot_id=b.id AND m.seq>b.last_read_seq
      AND m.sender_id=CAST(b.id AS TEXT) AND m.recipient_id='user' AND m.kind='message') AS unread_count,
    (SELECT ${aggregate} FROM (${sources}) labels
      WHERE NOT EXISTS (SELECT 1 FROM connector_accounts a WHERE a.owner_user_id=b.owner_user_id
        AND label=a.name || ' (' || a.connector_type || ')'
        AND (a.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=b.id)))
      AND NOT EXISTS (SELECT 1 FROM bot_mcp_connections c JOIN bot_mcp_servers s ON s.id=c.server_id
        WHERE c.bot_id=b.id AND label='MCP server ' || s.name)) AS move_reconnect`;
}

type ReactionTarget = Pick<MessageRow, "bot_id" | "kind" | "sender_id" | "recipient_id" | "exchange_id">;

/** Only a direct owner/bot message supports a private reaction. */
export function botReactionActor(message: ReactionTarget) {
  if (message.kind !== "message" || message.exchange_id !== null) return undefined;

  if (message.sender_id === message.bot_id && message.recipient_id === "user") return "user";

  if (message.sender_id === "user" && message.recipient_id === message.bot_id) return "bot";

  return undefined;
}

/** An external message may become the latest preview in the same polling interval as an owner alert. */
export function unreadBehindPreview(sql: SqlClient.SqlClient, owner: string, ids: string[]) {
  return sql<MessageRow>`SELECT latest.*, CAST(latest.seq AS TEXT) AS message_seq FROM bots b
    JOIN bot_messages latest ON latest.id=(SELECT m.id FROM bot_messages m
      WHERE m.bot_id=b.id AND m.seq>b.last_read_seq AND m.sender_id=CAST(b.id AS TEXT)
      AND m.recipient_id='user' AND m.kind='message' ORDER BY m.seq DESC LIMIT 1)
    WHERE b.owner_user_id=${owner} AND b.id IN (${uuidSet(sql, ids)})`.pipe(messageRows(sql));
}

export function needsUnreadPreview(row: MessageRow | undefined) {
  return !!row?.messenger_label && row.recipient_id !== "user";
}

export function chatPreview(sql: SqlClient.SqlClient) {
  return sql`(m.message_key<>'reset-origin' AND (m.messenger_label IS NOT NULL OR (m.sender_id<>'activity' AND (t.conversation_id IS NULL
    OR (m.sender_id=CAST(m.bot_id AS TEXT) AND m.recipient_id='user' AND m.kind='message')))))`;
}

export const PLUGIN_PROPOSAL_MESSAGE_PREFIX = "plugin-proposal:";

/** Project a ZIP only when the private timeline row has a completed platform receipt for a matching bot upload. */
export function pluginProposalFile(sql: SqlClient.SqlClient) {
  const callId = sql`substr(m.message_key,${PLUGIN_PROPOSAL_MESSAGE_PREFIX.length + 1})`;
  const attachmentId = sql`c.result->>'attachment_id'`;

  const uuidValue = (value: typeof callId) =>
    isSqlite(sql) ? value : sql`CASE WHEN pg_input_is_valid(${value}, 'uuid') THEN (${value})::uuid END`;

  return sql`CASE WHEN m.sender_id='activity' AND m.recipient_id='user'
      AND m.kind='event' AND m.exchange_id IS NULL AND m.messenger_label IS NULL
      AND substr(m.message_key,1,${PLUGIN_PROPOSAL_MESSAGE_PREFIX.length})=${PLUGIN_PROPOSAL_MESSAGE_PREFIX}
    THEN (SELECT ${jsonObjectFunction(sql)}('id',a.id,'name',a.name,'mimeType',a.mime_type,
      'kind',a.kind,'sizeBytes',a.size_bytes,'sha256',a.sha256)
      FROM bot_tool_calls c JOIN attachments a ON a.id=${uuidValue(attachmentId)}
      JOIN bots b ON b.id=m.bot_id AND b.owner_user_id=a.owner_user_id
      WHERE c.id=${uuidValue(callId)} AND c.turn_id=m.turn_id AND c.status='completed'
        AND c.tool->>'source'='platform' AND c.tool->>'name'=${PLUGIN_PROPOSAL_TOOL} AND c.result->>'status'='proposed'
        AND a.bot_id=b.id AND a.bot_turn_id=t.id AND t.bot_id=b.id AND a.thread_id IS NULL
        AND a.kind='file' AND a.mime_type='application/zip')
    END AS plugin_proposal_file`;
}

function browserCard(row: MessageRow) {
  const prefix = `activity:${browserHandoffKey}:`;

  if (
    row.sender_id !== "activity" ||
    row.kind !== "event" ||
    row.recipient_id !== "user" ||
    !row.message_key?.startsWith(prefix)
  )
    return;

  const [browserThreadId, browserHandoffId, extra] = row.message_key.slice(prefix.length).split(":");

  if (
    !browserThreadId ||
    !browserHandoffId ||
    extra !== undefined ||
    !isUuid(browserThreadId) ||
    !isUuid(browserHandoffId)
  )
    return;

  return { browserThreadId, browserHandoffId };
}

export function messageView(row: MessageRow) {
  const setupPrefix = `activity:${CONNECTOR_SETUP_EVENT}:`;

  // The reserved event key distinguishes the encoded patch from ordinary chat text.
  const themeBuilderPatch =
    row.sender_id === "activity" &&
    row.kind === "event" &&
    row.message_key?.startsWith(`activity:${THEME_PROPOSAL_EVENT}:`)
      ? row.text
      : "";

  return create(bots.BotMessageSchema, {
    id: row.id,
    seq: BigInt(row.message_seq ?? row.seq),
    botId: row.bot_id,
    senderId:
      row.messenger_label && row.sender_id === "activity"
        ? row.recipient_id === "channel"
          ? row.bot_id
          : "channel"
        : row.sender_id,
    messengerLabel: row.messenger_label ?? "",
    messengerPost: row.messenger_post,
    recipientId: row.recipient_id,
    kind: row.kind,
    text: themeBuilderPatch ? "Theme proposal available in web and desktop" : (row.messenger_body ?? row.text),
    exchangeId: row.exchange_id ?? "",
    createdAt: timestampFromDate(new Date(row.created_at)),
    failed: row.kind === "event" && row.message_key === "answer" && row.turn_status === "failed",
    routineActivity: Boolean(row.routine_activity),
    errorCode:
      row.sender_id === "activity" && row.message_key === "activity:failed"
        ? "MESSENGER_REQUEST_FAILED"
        : (row.error_code ?? ""),
    errorSource: row.error_source ?? "",
    settingChanges: row.setting_changes ?? [],
    mentions: storedMentions(row.mentions),
    quotes: row.quotes.map(toUiQuote),
    reactions: row.reactions,
    reactionsAvailable: !!botReactionActor(row),
    threadReplyExcerpt: row.thread_report ? threadReplyExcerpt(row.thread_report, row.sender_id) : "",
    answeredQuestionId: row.answered_question_id ?? "",
    attachments: (row.attachments ?? []).map(toUiAttachment),
    themeBuilderPatch,
    ...browserCard(row),
    vaultRequestId:
      row.sender_id === "activity" && row.kind === "event" && row.message_key?.startsWith("activity:vault:")
        ? row.message_key.slice("activity:vault:".length)
        : "",
    connectorSetupAccountId:
      row.sender_id === "activity" && row.kind === "event" && row.message_key?.startsWith(setupPrefix)
        ? row.message_key.slice(setupPrefix.length).split(":")[0]!
        : "",
    pluginProposal: row.plugin_proposal_file
      ? create(ui.PluginProposalSchema, {
          attachment: toUiAttachment({ ...row.plugin_proposal_file, hasThumbnail: false, path: "" }),
        })
      : undefined,
  });
}

export function approvalDeadline(row: ApprovalRow) {
  return row.expires_at && !(row.parked && row.kind === "question") ? new Date(row.expires_at) : undefined;
}

function visibleFields(row: ApprovalRow, desktop: bots.BotApprovalRule | undefined, question: boolean) {
  if (row.prompt_field) return [{ label: row.prompt_field, value: row.prompt.slice(row.prompt.indexOf("\n") + 1) }];

  if (!row.arguments || question) return [];

  if (desktop && (desktop.kind === "browser" || desktop.kind === "device"))
    return [
      { label: "Computer", value: desktop.automationComputer },
      ...(desktop.kind === "device" ? [{ label: "Device", value: desktop.automationDevice }] : []),
      { label: "Task", value: row.prompt.split("\n").slice(2).join("\n") },
      { label: "Access", value: automationNotice(desktop.kind) },
    ];

  const fields = desktop
    ? [
        { label: "Computer", value: desktopComputer(desktop) },
        { label: "Task", value: String(row.arguments["prompt"] ?? row.prompt.split("\n").slice(2).join("\n")) },
        {
          label: "Access",
          value: row.arguments["operation"] ? row.prompt.split("\n", 2)[1] || directDesktopNotice : desktopAccessNotice,
        },
      ]
    : [
        ...(row.restricted_thread_id ? [{ label: "Sharing", value: threadSharingNotice }] : []),
        ...approvalFields(row.arguments).filter((field) => field.label !== "Attachment ids"),
      ];

  const ids = row.arguments["attachment_ids"];
  const files = row.prompt.lastIndexOf("\nFiles:\n");

  if (Array.isArray(ids) && ids.length && files >= 0)
    fields.push({ label: "Files", value: row.prompt.slice(files + 8) });

  return fields;
}

export function approvalView(row: ApprovalRow, questionArgs = row.arguments) {
  const questions = row.kind === "question" ? storedBotQuestions(questionArgs) : [];
  const deadline = approvalDeadline(row);
  const ruleOptions = decodedRules(row.rule_options);
  const desktop = ruleOptions.find((option) => ["desktop", "browser", "device"].includes(option.kind));

  return create(bots.BotApprovalSchema, {
    id: row.id,
    botId: row.bot_id,
    turnId: row.turn_id,
    kind: row.kind,
    prompt: row.prompt,
    sourceContext: row.source_context ?? "",
    questions,
    fields: visibleFields(row, desktop, questions.length > 0),
    status: row.status,
    answer: row.answer,
    expiresAt: deadline ? timestampFromDate(deadline) : undefined,
    createdAt: timestampFromDate(new Date(row.created_at)),
    options: Array.isArray(row.options)
      ? row.options
          .filter((o): o is string => typeof o === "string" && o.trim() !== "")
          .slice(0, 6)
          .map((o) => o.slice(0, 200))
      : [],
    proposedBot: row.proposed_bot ? botConfigurationView(row.proposed_bot) : undefined,
    routineTitle: row.routine_title ?? "",
    routineKind: row.routine_kind ?? "",
    ruleOptions,
    allowedByRule: row.allowed_by_rule ? fromJson(bots.BotApprovalRuleSchema, row.allowed_by_rule) : undefined,
    parked: Boolean(row.parked),
  });
}

export const uuid = () => Bun.randomUUIDv7();
export const MAX_BOTS_PER_USER = 50;

export { requiredString } from "./json.ts";

export function remoteUrl(raw: string): string {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new Invalid("a remote http(s) URL is required");
  }

  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash || url.search)
    throw new Invalid("use an http(s) URL without credentials, query or fragment; put tokens in headers");

  // Connection definitions are explicit user input. Redirects are refused by the MCP client.
  return url.toString();
}
