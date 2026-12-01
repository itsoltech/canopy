import { archiveOnlyTables, localOnlyTables } from "./consolidation-excluded-tables.ts";
import { memoryImportTables } from "./consolidation-memory.ts";

export interface ImportTable {
  name: string;
  filter: string;
  sqliteFilter?: string;
  secret?: string;
  sinceMigration?: number;
  // Merge scopes are resolved against the selected target owner before rebasing its ID.
  matchAfterRebase?: boolean;
  merge?: { owner: string; match: string; update: readonly string[] };
  sequence?: "id" | "seq";
  idKind?: string;
}

export const SLACK_CONTEXT_MIGRATION = 220;

/** Parked bot cards: approvals and continuation turns gain columns. */
export const BOT_PARKED_MIGRATION = 228;

export const BOT_SKILLS_MIGRATION = 232;
export const GITHUB_AGENT_ACCESS_MIGRATION = 233;

/** Event triggers: routines gain trigger columns and the scopes table. */
export const BOT_TRIGGERS_MIGRATION = 229;

/** Conversations record direct messages and the outbox records sent message IDs; both copy as plain values. */
export const MESSENGER_PROVIDERS_MIGRATION = 224;

/** Adds threads.transfer_pending_id: null whenever consolidation runs (an unfinished transfer blocks it). */
export const THREAD_TRANSFERS_MIGRATION = 227;

const owned = "s.owner_user_id=$1";

const thread = (column = "thread_id") =>
  `EXISTS (SELECT 1 FROM threads t WHERE t.id=s.${column} AND t.owner_user_id=$1 AND t.moved_to IS NULL)`;

const bot = (column = "bot_id") =>
  `EXISTS (SELECT 1 FROM bots b WHERE b.id=s.${column} AND b.owner_user_id=$1 AND b.moved_to IS NULL)`;

const worker = (column = "worker_id") =>
  `EXISTS (SELECT 1 FROM workers w WHERE w.id=s.${column} AND w.owner_user_id=$1)`;

const project = (column = "project_id") =>
  `EXISTS (SELECT 1 FROM projects p WHERE p.id=s.${column} AND p.owner_user_id=$1)`;

const botTurn = (column = "turn_id") =>
  `EXISTS (SELECT 1 FROM bot_turns bt JOIN bots b ON b.id=bt.bot_id
    WHERE bt.id=s.${column} AND b.owner_user_id=$1 AND b.moved_to IS NULL)`;

const schedule = `EXISTS (SELECT 1 FROM schedules a JOIN projects p ON p.id=a.project_id
  WHERE a.id=s.schedule_id AND p.owner_user_id=$1 AND (a.thread_id IS NULL OR EXISTS (
    SELECT 1 FROM threads t WHERE t.id=a.thread_id AND t.owner_user_id=p.owner_user_id AND t.moved_to IS NULL)))`;

const connector = `EXISTS (SELECT 1 FROM connector_accounts a WHERE a.id=s.account_id AND a.owner_user_id=$1 AND a.connector_type<>'github_repository')`;
const attachment = `${owned} AND (s.thread_id IS NULL OR ${thread()}) AND (s.bot_id IS NULL OR ${bot()})`;

const sameOwner = "d.owner_user_id=$2";
const sameId = "d.id=s.id";

const rootTables: ImportTable[] = [
  {
    name: "projects",
    filter: owned,
    idKind: "project",
    merge: {
      owner: sameOwner,
      match: `${sameId} OR (d.kind='scratch' AND s.kind='scratch')
        OR (d.slug=s.slug AND d.kind=s.kind AND d.archived_at IS NULL AND s.archived_at IS NULL)
        OR EXISTS (SELECT 1 FROM config_items c JOIN cc_project_identity i ON i.global_id=c.global_id
          WHERE c.owner_user_id=d.owner_user_id AND c.kind='project' AND c.local_id=CAST(d.id AS TEXT) AND i.id=s.id)`,
      update: ["name", "description", "color", "image_base64", "updated_at"],
    },
  },
  { name: "workers", filter: owned, idKind: "worker" },
  { name: "project_workspaces", filter: `${project()} AND ${worker()}`, idKind: "workspace" },
  {
    name: "agents",
    filter: "s.created_by=$1 AND (s.owner_user_id=$1 OR (s.owner_user_id IS NULL AND s.scope='global'))",
    idKind: "agent",
    merge: {
      owner: sameOwner,
      match: `${sameId} OR (d.slug=s.slug AND d.archived_at IS NULL AND s.archived_at IS NULL)`,
      update: [
        "name",
        "description",
        "kind",
        "provider",
        "model",
        "instructions",
        "permission_mode",
        "config",
        "revision",
        "updated_at",
      ],
    },
  },
  { name: "threads", filter: `${owned} AND s.moved_to IS NULL`, idKind: "thread" },
  { name: "bots", filter: `${owned} AND s.moved_to IS NULL`, idKind: "bot" },
  {
    name: "schedules",
    filter: `${project()} AND (s.thread_id IS NULL OR ${thread()})`,
    idKind: "schedule",
  },
  { name: "attachments", filter: attachment, idKind: "attachment" },
  {
    name: "user_settings",
    filter: "s.user_id=$1",
    merge: { owner: "d.user_id=$2", match: "true", update: ["settings", "version", "updated_at"] },
  },
  {
    name: "project_settings",
    filter: project(),
    matchAfterRebase: true,
    merge: {
      owner: `EXISTS (SELECT 1 FROM projects p WHERE p.id=d.project_id AND p.owner_user_id=$2)`,
      match: "d.project_id=s.project_id",
      update: ["settings", "version", "updated_by", "updated_at"],
    },
  },
  {
    name: "secrets",
    filter: owned,
    secret: "ciphertext",
    idKind: "secret",
    merge: {
      owner: sameOwner,
      match: `${sameId} OR d.name=s.name`,
      update: ["ciphertext", "key_id", "rotated_at"],
    },
  },
  {
    name: "connector_accounts",
    filter: `${owned} AND s.connector_type<>'github_repository'`,
    secret: "credentials",
    idKind: "connector",
    merge: {
      owner: sameOwner,
      match: `${sameId} OR (d.namespace=s.namespace AND d.connector_type=s.connector_type)`,
      update: [
        "name",
        "url",
        "transport",
        "auth_kind",
        "credentials",
        "key_id",
        "legacy_headers",
        "status",
        "all_projects",
        "no_project",
        "tools",
        "revision",
        "updated_at",
        "error",
        "slack_team_id",
        "slack_refresh_attempt",
        "slack_refresh_started_at",
      ],
    },
  },
  {
    name: "connector_oauth_apps",
    filter: owned,
    secret: "credentials",
    merge: {
      owner: sameOwner,
      match: "d.connector_type=s.connector_type",
      update: ["credentials", "client_id", "updated_at"],
    },
  },
  { name: "proxies", filter: owned },
  {
    name: "provider_instances",
    filter: "NOT s.built_in AND s.created_by=$1",
    merge: {
      owner: "d.created_by=$2 AND NOT d.built_in",
      match: "d.harness=s.harness AND d.id=s.id",
      update: [
        "label",
        "kind",
        "base_url",
        "api_key",
        "env",
        "runtime",
        "accent_color",
        "favorites",
        "hidden_models",
        "shown_models",
        "custom_models",
        "all_workers",
        "revision",
        "updated_at",
        "proxy_id",
      ],
    },
  },
  { name: "provider_instance_workers", filter: worker() },
];

const threadData = [
  "goals",
  "turns",
  "turn_steers",
  "thread_events",
  "thread_items",
  "thread_blobs",
  "thread_message_receipts",
  "interaction_requests",
  "background_task_notes",
  "computer_moved_threads",
  "thread_transcript_compaction",
];

const botData = ["bot_turns", "bot_routines", "bot_approvals", "bot_handoff_notes", "bot_wakeups"];

const botChannel = (throughConversation = false) => `EXISTS (SELECT 1 FROM bot_channel_routes r
  ${throughConversation ? "JOIN bot_channel_conversations c ON c.route_id=r.id" : ""}
  JOIN bots b ON b.id=r.bot_id WHERE ${throughConversation ? "c.id=s.conversation_id" : "r.id=s.route_id"}
    AND r.owner_user_id=$1 AND b.owner_user_id=r.owner_user_id AND b.moved_to IS NULL)`;

const telegramHistory = (subscribed: string) => `EXISTS (SELECT 1 FROM bot_channel_routes r JOIN bots b ON b.id=r.bot_id
  JOIN messenger_accounts a ON a.id=r.account_id WHERE r.id=s.route_id AND r.owner_user_id=$1
  AND b.owner_user_id=r.owner_user_id AND b.moved_to IS NULL AND a.owner_user_id=r.owner_user_id
  AND a.provider='telegram' AND r.deleted_at IS NULL AND a.deleted_at IS NULL AND ${subscribed})`;

const repoData: ImportTable[] = [
  ...["import_runs", "import_items", "import_library_items"].map((name) => ({ name, filter: owned })),
  { name: "thread_imports", filter: `${owned} AND ${thread()}` },
  { name: "worktrees", filter: `${owned} AND ${project()} AND ${worker()}` },
  {
    name: "project_agent_roles",
    filter: project(),
    sinceMigration: 241,
    matchAfterRebase: true,
    merge: {
      owner: "EXISTS (SELECT 1 FROM projects p WHERE p.id=d.project_id AND p.owner_user_id=$2)",
      match: "d.project_id=s.project_id AND d.slug=s.slug",
      update: ["revision", "markdown", "frontmatter_bytes", "provider_binding", "adopted_revision"],
    },
  },
  {
    name: "project_agent_role_legacy_sources",
    sinceMigration: 241,
    filter: `EXISTS (SELECT 1 FROM project_workspaces w JOIN projects p ON p.id=w.project_id
      JOIN workers h ON h.id=w.worker_id AND h.owner_user_id=p.owner_user_id
      WHERE w.id=s.workspace_id AND p.owner_user_id=$1 AND (s.worktree_id IS NULL OR EXISTS (
        SELECT 1 FROM worktrees t WHERE t.id=s.worktree_id AND t.workspace_id=w.id
          AND t.project_id=p.id AND t.owner_user_id=p.owner_user_id AND t.worker_id=h.id)))`,
  },
  {
    name: "worktree_settings",
    filter: owned,
    matchAfterRebase: true,
    merge: {
      owner: sameOwner,
      match: "d.project_id IS NOT DISTINCT FROM s.project_id AND d.worker_id IS NOT DISTINCT FROM s.worker_id",
      update: ["settings", "version", "updated_at"],
    },
  },
  {
    name: "checkout_heads",
    filter: `EXISTS (SELECT 1 FROM project_workspaces pw JOIN projects p ON p.id=pw.project_id
    JOIN workers w ON w.id=pw.worker_id AND w.owner_user_id=p.owner_user_id
    WHERE pw.id=s.workspace_id AND p.owner_user_id=$1)`,
  },
  { name: "workspace_copies", filter: `${owned} AND ${project()} AND ${worker()}` },
  { name: "workspace_copy_presets", filter: owned },
  { name: "github_accounts", filter: owned, secret: "credentials" },
  { name: "github_installations", filter: owned },
  { name: "github_installation_repositories", filter: owned },
  { name: "github_repository_accounts", filter: owned },
  { name: "github_pull_requests", filter: owned },
  { name: "thread_pull_requests", filter: `${owned} AND ${thread()}` },
  { name: "github_git_contexts", filter: `${owned} AND ${thread()}`, sequence: "id" },
  { name: "pr_check_watches", filter: `${owned} AND ${thread()}` },
  { name: "pr_check_notes", filter: thread() },
];

const ownedBlob = `EXISTS (SELECT 1 FROM attachments a
  WHERE (${attachment.replaceAll("s.", "a.")})
    AND (a.sha256=s.sha256 OR a.thumb_sha256=s.sha256))
  OR EXISTS (SELECT 1 FROM thread_blobs tb JOIN threads t ON t.id=tb.thread_id
    WHERE tb.sha256=s.sha256 AND t.owner_user_id=$1 AND t.moved_to IS NULL)`;

export const importTables: readonly ImportTable[] = [
  ...rootTables,
  ...repoData,
  ...threadData.map((name) => ({ name, filter: thread() })),
  ...botData.map((name) => ({ name, filter: bot() })),
  { name: "bot_skills", filter: bot(), sinceMigration: BOT_SKILLS_MIGRATION },
  {
    name: "bot_trigger_scopes",
    filter: `${owned} AND EXISTS (SELECT 1 FROM bot_routines r JOIN bots b ON b.id=r.bot_id
      WHERE r.id=s.trigger_id AND b.owner_user_id=$1 AND b.moved_to IS NULL)`,
    sinceMigration: BOT_TRIGGERS_MIGRATION,
  },
  { name: "thread_reads", filter: `s.user_id=$1 AND ${thread()}` },
  { name: "thread_visuals", filter: `${owned} AND ${thread()}` },
  {
    name: "goal_provider_usage",
    filter: `EXISTS(SELECT 1 FROM goals g JOIN threads t ON t.id=g.thread_id
    WHERE g.id=s.goal_id AND t.owner_user_id=$1 AND t.moved_to IS NULL)`,
    sinceMigration: 236,
  },
  { name: "thread_provider_switches", filter: thread(), sinceMigration: 236 },
  { name: "thread_rewinds", filter: `${owned} AND ${thread()}` },
  {
    name: "thread_rewind_turns",
    filter: `EXISTS (SELECT 1 FROM thread_rewinds r JOIN threads t ON t.id=r.thread_id
    WHERE r.id=s.rewind_id AND r.owner_user_id=$1 AND t.owner_user_id=r.owner_user_id AND t.moved_to IS NULL)`,
  },
  { name: "thread_secrets", filter: thread(), secret: "ciphertext" },
  { name: "agent_bus_calls", filter: thread("source_thread_id") },
  { name: "blobs", filter: ownedBlob },
  { name: "schedule_runs", filter: schedule },
  { name: "schedule_worktree_preparations", filter: schedule },
  { name: "worker_configs", filter: worker() },
  { name: "worker_config_history", filter: worker() },
  { name: "worker_config_secrets", filter: worker() },
  { name: "worker_journal_cursors", filter: `${worker()} AND ${thread()}` },
  { name: "worker_event_quarantine", filter: `${worker()} AND ${thread()}` },
  { name: "worker_model_catalogs", filter: worker() },
  { name: "worker_environments", filter: worker() },
  {
    name: "worker_commands",
    filter: `${worker()} AND (s.thread_id IS NULL OR ${thread()})
    AND s.status NOT IN ('pending','delivered')`,
  },
  { name: "bot_started_threads", filter: `${bot()} AND ${thread()}` },
  { name: "bot_approval_rules", filter: `${owned} AND ${bot()}` },
  { name: "bot_tool_calls", filter: botTurn() },
  { name: "bot_messages", filter: `${bot()} AND ${botTurn()}`, sequence: "seq" },
  { name: "bot_thread_watches", filter: `${bot()} AND ${thread("target_thread_id")}` },
  {
    name: "bot_thread_question_deliveries",
    filter: `EXISTS (SELECT 1 FROM bot_thread_watches w JOIN bots b
    ON b.id=w.bot_id JOIN threads t ON t.id=w.target_thread_id WHERE w.call_id=s.call_id
    AND b.owner_user_id=$1 AND t.owner_user_id=b.owner_user_id AND b.moved_to IS NULL AND t.moved_to IS NULL)`,
  },
  { name: "bot_harness_turns", filter: `${bot()} AND ${worker()}` },
  { name: "bot_harness_events", filter: `${botTurn()} AND ${worker()}` },
  { name: "bot_harness_cursors", filter: `${bot()} AND ${worker()}` },
  { name: "bot_mcp_servers", filter: owned },
  { name: "bot_mcp_connections", filter: bot() },
  { name: "bot_composer_drafts", filter: `${owned} AND ${bot()}` },
  { name: "connector_project_grants", filter: `${connector} AND ${project()}` },
  { name: "connector_bot_grants", filter: `${connector} AND ${bot()}` },
  {
    name: "connector_executions",
    filter: `${connector} AND ${owned} AND (s.thread_id IS NULL OR ${thread()}) AND (s.bot_id IS NULL OR ${bot()})`,
  },
  { name: "messenger_accounts", filter: owned, secret: "credentials" },
  { name: "bot_channel_routes", filter: `${owned} AND ${bot()}` },
  { name: "bot_channel_conversations", filter: botChannel() },
  ...["slack_channel_contexts", "slack_channel_context_messages", "slack_channel_topics"].map((name) => ({
    name,
    filter: botChannel(),
    sinceMigration: SLACK_CONTEXT_MIGRATION,
  })),
  {
    name: "telegram_channel_history",
    sinceMigration: 245,
    filter: telegramHistory("s.channel_id=ANY(r.channel_ids) AND s.author_id=ANY(r.user_ids)"),
    sqliteFilter: telegramHistory(
      "s.channel_id IN (SELECT value FROM json_each(r.channel_ids)) AND s.author_id IN (SELECT value FROM json_each(r.user_ids))",
    ),
  },
  ...memoryImportTables,
  { name: "bot_channel_inputs", filter: botChannel(true) },
  { name: "bot_channel_messages", filter: botChannel(true), sequence: "id" },
  {
    name: "messenger_events",
    filter: `EXISTS (SELECT 1 FROM messenger_accounts a
    WHERE a.id=s.account_id AND a.owner_user_id=$1)`,
  },
  { name: "messenger_outbound", filter: `${botChannel(true)} AND s.status NOT IN ('pending','sending')` },
  ...[
    "agent_skills",
    "agent_skill_versions",
    "agent_marketplaces",
    "agent_marketplace_catalogs",
    "agent_plugins",
    "agent_plugin_versions",
    "instruction_documents",
    "instruction_document_versions",
  ].map((name) => ({ name, filter: owned })),
];

export const sqliteImportTables: readonly ImportTable[] = [
  ...importTables,
  { name: "bot_history_resets", filter: `${bot()} AND s.lease_until IS NULL` },
];

export const coveredTables = new Set([
  ...importTables.map((table) => table.name),
  ...localOnlyTables,
  ...archiveOnlyTables,
  "gateway_consolidation_receipts",
  "gateway_consolidation_ids",
  "gateway_relocation_fence",
  "gateway_relocation_receipts",
]);
