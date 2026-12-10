const threadContent = [
  "attachments",
  "background_task_notes",
  "composer_drafts",
  "computer_moved_threads",
  "connector_executions",
  "github_mutation_receipts",
  "goals",
  "import_items",
  "interaction_requests",
  "pr_check_notes",
  "pr_check_watches",
  "schedules",
  "thread_blobs",
  "thread_events",
  "thread_image_publications",
  "thread_items",
  "thread_message_receipts",
  "thread_replication_content",
  "thread_replication_content_leases",
  "thread_replication_entity_content",
  "thread_replication_journal",
  "thread_replication_seed_entities",
  "thread_replication_snapshot_generations",
  "thread_rewinds",
  "thread_secrets",
  "thread_visuals",
  "turn_steers",
  "turns",
  "worker_commands",
  "worker_event_quarantine",
];

// Serialized SQLite writes also exclude concurrent blob retention and purging while checking a row.
const targets = [
  ...threadContent.map((table) => ({ table, predicate: "t.id = NEW.thread_id" })),
  { table: "agent_bus_calls", predicate: "t.id = NEW.source_thread_id" },
  {
    table: "computer_moves",
    predicate: "NEW.kind='thread' AND t.id=NEW.item_id AND t.owner_user_id=NEW.owner_user_id",
  },
  {
    table: "computer_agent_calls",
    predicate: "NEW.actor_kind='thread' AND t.id=NEW.actor_id AND t.owner_user_id=NEW.owner_user_id",
  },
];

export const purgeGuards = targets
  .flatMap(({ table, predicate }) =>
    ["INSERT", "UPDATE"].map(
      (op) =>
        `CREATE TRIGGER ${table}_purge_content_${op.toLowerCase()}
  BEFORE ${op} ON ${table}
  WHEN EXISTS (SELECT 1 FROM threads t WHERE ${predicate} AND t.purged_at IS NOT NULL
    AND t.id IS NOT canopy_current_setting('canopy.thread_purge'))
  BEGIN SELECT RAISE(IGNORE); END;`,
    ),
  )
  .join("\n");
