const internal = new Set([
  "bot_command_tool_storage",
  "bot_command_tools",
  "bot_tool_definitions",
  "canopy_postgres_import",
  "canopy_sqlite_counters",
  "canopy_replication_pending",
  "canopy_replication_adjustments",
  "canopy_slack_topic_keys",
  // Derived from admitted turns and steers after import and on each local write.
  "issue_thread_mentions",
  "slack_context_reply_sources",
  "slack_topics_dependencies",
  "thread_transfers_committed_family",
  "slack_topics_search",
  // Pending interrupts belong to the gateway that issued the worker update.
  "worker_update_interrupts",
  "thread_storage_compaction",
  "worker_pool_configurations",
  "worker_pool_boat_bases",
  "worker_pool_git",
  "worker_pool_network",
  "worker_pool_policies",
  "worker_pool_leases",
  "worker_pool_intervals",
  "automation_flows",
  "automation_runs",
  "automation_threads",
  "automation_scenarios",
  "autoresearch_cleanup",
  "autoresearch_deleted",
  "autoresearch_plans",
  "autoresearch_runs",
  "autoresearch_sources",
  "autoresearch_templates",
  "autoresearch_threads",
  "autoresearch_trials",
  "autoresearch_worktrees",
  // Discord verification stays local to the gateway that paired the account.
  "discord_account_owners",
  "messenger_display_names",
  // Authority to edit a remote post stays with the gateway that sent it.
  "messenger_posts",
  // Review settings, attempts and decisions stay with the owner on this gateway.
  "memory_note_reviews",
  "memory_note_review_runs",
  "memory_note_suggestions",
  "bot_connector_batches",
  // Personal vault data and bot permissions stay on the originating gateway.
  "personal_vault_entries",
  "personal_vault_grants",
  "personal_vault_requests",
  // Process watchdogs and their pending wake-up notes are local to the SQLite gateway.
  "process_watchdogs",
  "process_watchdog_notes",
  // Outbound subscriptions and deliveries belong to the issuing gateway and its OAuth grant.
  "external_mcp_webhooks",
  "external_mcp_deliveries",
]);

export function isSqliteSchemaInternalTable(name: string) {
  return (
    internal.has(name) ||
    name.startsWith("sqlite_") ||
    /^slack_topics_search_(config|content|data|docsize|idx)$/.test(name)
  );
}
