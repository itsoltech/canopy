import type { JsonValue } from "@bufbuild/protobuf";
import { Predicate } from "effect";
import type { ComputerDialect } from "./storage.ts";

/** Move wire fields. Restrict thread exports to their public move metadata. */
const tables = {
  attachments: {
    scalar:
      "id owner_user_id sha256 thumb_sha256 name mime_type kind width height thread_id turn_id bot_id bot_turn_id slack_file_id",
    int64: "size_bytes duration_ms",
    date: "created_at",
  },
  threads: {
    scalar:
      "id project_id kind parent_thread_id runtime provider provider_profile_id cwd title title_source remote_parent_ref remote_parent_kind memory_audience provider_binding_id",
    json: "settings",
    int64: "last_seq",
    date: "created_at archived_at snoozed_until",
    flag: "auto_archive_on_merge snoozed",
  },
  schedules: {
    scalar:
      "id thread_id kind prompt cron timezone max_runs runs missed_policy status created_by_user_id created_by_call_id hops lease_owner last_turn_id project_id target concurrency name placement_cursor version last_edited_by_user_id memory_audience",
    date: "run_at until next_run_at lease_until created_at updated_at last_edited_at occurrence_at",
    json: "new_thread",
  },
  thread_visuals: {
    scalar:
      "visual_id version thread_id owner_user_id turn_id call_id item_id title description height schema_version kit_version spec sha256",
    date: "created_at",
    flag: "html_document",
  },
  bots: {
    scalar:
      "id owner_user_id client_request_id provider provider_instance status_line created_by_bot_id created_by_bot_name moved_to history_generation",
    json: "configuration move_notes",
    int64: "revision last_read_seq",
    date: "created_at updated_at deleted_at archived_at",
  },
  bot_history_resets: { scalar: "id bot_id request_id", int64: "cutoff_seq" },
  bot_turns: {
    scalar:
      "id bot_id client_request_id input hops status lease_token reply_to_bot_id exchange_id routine_id routine_title handoff_instance_label remote_recipient_ref conversation_id steer_target_id resume_approval_id",
    json: "checkpoint handoff_configuration slack_context_sources",
    date: "lease_until created_at finished_at handoff_deadline",
    flag: "reaction_input",
    int64: "slack_context_epoch",
  },
  bot_messages: {
    scalar:
      "id bot_id turn_id message_key sender_id recipient_id kind text exchange_id error_code error_source messenger_label messenger_body",
    int64: "seq",
    date: "created_at",
    json: "mentions quotes attachments reactions",
  },
  bot_tool_calls: {
    scalar: "id turn_id call_key status",
    json: "tool arguments result",
    flag: "linked_remote",
  },
  bot_approvals: {
    scalar: "id bot_id turn_id kind prompt status answer restricted_thread_id note",
    date: "created_at answered_at expires_at",
    json: "proposed_bot rule_options allowed_by_rule",
    flag: "parked",
  },
  bot_handoff_notes: {
    scalar: "turn_id bot_id model note fallback_reason",
    date: "created_at",
  },
  bot_skills: {
    scalar: "bot_id name description instructions revision",
  },
  bot_routines: {
    scalar:
      "id bot_id title instructions cron timezone schedule_text hops last_outcome run_count kind event revision limit_hits",
    flag: "enabled auto_paused",
    date: "created_at updated_at deleted_at last_run_at next_run_at revised_at limit_hour",
    json: "filter",
  },
  bot_wakeups: {
    scalar: "id bot_id prompt hops",
    date: "run_at",
    flag: "cancelled delivered",
  },
} satisfies Record<string, MoveFields>;

type MoveFields = { scalar: string; date?: string; json?: string; flag?: string; int64?: string };

export type MoveTable = keyof typeof tables;

function fields(table: MoveTable) {
  const descriptor: MoveFields = tables[table];

  return Object.entries(descriptor).flatMap(([kind, names]) => names.split(" ").map((name) => ({ name, kind })));
}

export function moveRowObject(d: ComputerDialect, table: MoveTable, alias: string) {
  const columns = fields(table).filter(({ name }) => d.sqlite || table !== "bots" || name !== "history_generation");

  const pairs = columns.map(({ name, kind }) => {
    const column = `${alias}."${name}"`;
    let value = column;

    if (kind === "int64") value = `CAST(${column} AS text)`;

    if (d.sqlite && kind === "json") value = `json(${column})`;

    if (d.sqlite && kind === "flag") value = `json(CASE ${column} WHEN 1 THEN 'true' WHEN 0 THEN 'false' END)`;

    return `'${name}',${value}`;
  });

  return `${d.sqlite ? "json_object" : "json_build_object"}(${pairs.join(",")})`;
}

/** Keep all six fractional digits from older PostgreSQL homes and translate their timezone offset. */
export function moveTime(at: string) {
  if (at === "infinity" || at === "-infinity") return at;
  const fraction = at.match(/\.(\d+)(?:Z|[+-]\d{2}(?::?\d{2})?)$/i)?.[1] ?? "";

  return new Date(at).toISOString().slice(0, 23) + fraction.padEnd(6, "0").slice(3, 6) + "Z";
}

export function moveInsertColumns(
  table: MoveTable,
  rows: readonly Record<string, JsonValue | undefined>[],
  omit: readonly string[] = [],
) {
  return fields(table).filter(({ name }) => !omit.includes(name) && rows.some((row) => Object.hasOwn(row, name)));
}

export function moveBinding(kind: string, value: JsonValue | undefined) {
  if (value == null) return null;

  if (kind === "json") return JSON.stringify(value);

  if (kind === "date" && Predicate.isString(value)) return moveTime(value);

  return value;
}
