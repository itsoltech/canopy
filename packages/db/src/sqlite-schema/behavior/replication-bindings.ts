type Operation = "INSERT" | "UPDATE" | "DELETE";

interface Event {
  action: string;
  kind: string;
  thread?: string;
  owner?: string;
  entity?: string;
  related?: string;
  when?: string;
}

const operations: Operation[] = ["INSERT", "UPDATE", "DELETE"];

function changed(...cols: string[]) {
  return `(${cols.map((col) => "OLD." + col + " IS NOT NEW." + col).join(" OR ")})`;
}

function jsonChanged(oldValue: string, newValue: string) {
  return `((${oldValue} IS NULL)<>(${newValue} IS NULL) OR NOT canopy_json_equal(${oldValue},${newValue}))`;
}

const childEntities = new Map([
  ["turns", "id"],
  ["thread_items", "item_id"],
  ["turn_steers", "id"],
  ["goals", "id"],
  ["agent_bus_calls", "id"],
  ["interaction_requests", "id"],
  ["computer_moved_threads", null],
  ["thread_reads", null],
  ["thread_events", "seq"],
  ["worker_commands", "turn_id"],
]);

function childEvent(table: string, op: Operation, row: string): Event | undefined {
  if (!childEntities.has(table)) return;
  const col = childEntities.get(table);

  const event: Event = {
    action: "child",
    kind: `'${table}'`,
    thread: row + (table === "agent_bus_calls" ? ".source_thread_id" : ".thread_id"),
    entity: col ? `CAST(${row}.${col} AS TEXT)` : "NULL",
  };

  if (table === "computer_moved_threads") event.kind = "'history_reset'";

  if (table === "thread_events")
    event.when = op === "UPDATE" ? "(OLD.kind='notice' OR NEW.kind='notice')" : `${row}.kind='notice'`;

  if (table === "worker_commands") {
    event.kind = "'turns'";
    event.when = `${row}.turn_id IS NOT NULL`;

    if (op === "UPDATE") event.when += ` AND (${changed("status")} OR ${jsonChanged("OLD.result", "NEW.result")})`;
  }

  return event;
}

function metadataEvent(table: string, op: Operation, row: string): Event | undefined {
  const event: Event = { action: "metadata", kind: `'${table}'` };

  switch (table) {
    case "workers":
      event.entity = row + ".id";

      if (op === "UPDATE")
        event.when = `(${changed("id", "owner_user_id", "name", "os", "arch", "version", "credential_hash", "revoked_at", "created_at", "archived_at")} OR ${jsonChanged("OLD.capabilities", "NEW.capabilities")})`;
      break;
    case "projects":
    case "project_workspaces":
      event.entity = row + ".id";
      break;
    case "computer_peers":
      if (op !== "UPDATE") return;
      event.when = `(OLD.via_node_id IS NULL OR NEW.via_node_id IS NULL) AND ${changed("share_config", "peer_share_config")}`;
      break;
    case "worker_configs":
      if (op === "UPDATE")
        event.when = `(${changed("version", "applied_version", "applied_ok")} OR
        ${jsonChanged("(OLD.apply_report -> 'profiles')", "(NEW.apply_report -> 'profiles')")})`;
      break;
    case "config_items": {
      const alias = (r: string) =>
        `(${r}.kind='instance' AND ${r}.unsupported='' AND canopy_instance_alias(${r}.global_id,${r}.local_id))`;

      event.when =
        op === "UPDATE"
          ? `(${alias("NEW")} OR ${alias("OLD")}) AND ${changed("kind", "global_id", "local_id", "unsupported")}`
          : alias(row);
      break;
    }

    default:
      return;
  }

  return event;
}

function baseEvent(table: string, op: Operation, row: string): Event | undefined {
  if (table !== "threads") return childEvent(table, op, row) ?? metadataEvent(table, op, row);

  const event: Event = {
    action: "thread",
    kind: "'history_reset'",
    thread: row + ".id",
    entity: row + ".id",
    owner: row + ".owner_user_id",
  };

  if (op === "UPDATE") {
    event.kind = `CASE WHEN ${changed("fork_source_thread_id", "fork_after_turn_id")} THEN 'history_reset' ELSE 'threads' END`;
    event.when = "OLD.purged_at IS NULL";
  }

  return event;
}

// The original dependency triggers resolve target turns and fork descendants at commit.
const dependentEntities = new Map([
  [
    "threads",
    `SELECT u.thread_id,'turn',u.id FROM agent_bus_calls c JOIN turns u ON u.agent_call_id=c.id WHERE c.source_thread_id=OLD.entity_id
    UNION SELECT u.thread_id,'turn',u.id FROM interaction_requests q JOIN turns u ON u.interaction_request_id=q.id WHERE q.thread_id=OLD.entity_id
    UNION SELECT u.thread_id,'turn',u.id FROM interaction_requests q JOIN turns u ON u.agent_call_id=q.question_call_id WHERE q.answered_by_thread_id=OLD.entity_id`,
  ],
  [
    "turns",
    `SELECT source_thread_id,'delivery',id FROM agent_bus_calls WHERE target_turn_id=OLD.entity_id
    UNION ALL SELECT u.thread_id,'turn',u.id FROM agent_bus_calls c JOIN turns u ON u.agent_call_id=c.id
      WHERE c.source_turn_id=OLD.entity_id OR c.target_turn_id=OLD.entity_id`,
  ],
  ["agent_bus_calls", "SELECT thread_id,'turn',id FROM turns WHERE agent_call_id=OLD.entity_id"],
  [
    "interaction_requests",
    "SELECT thread_id,'turn',id FROM turns WHERE interaction_request_id=OLD.entity_id OR agent_call_id=OLD.related_id",
  ],
  ["schedules", "SELECT thread_id,'turn',id FROM turns WHERE schedule_id=OLD.entity_id"],
  ["bot_tool_calls", "SELECT thread_id,'turn',id FROM turns WHERE bot_call_id=OLD.entity_id"],
  ["background_task_notes", "SELECT thread_id,'turn',id FROM turns WHERE id=OLD.related_id"],
  ["worktrees", "SELECT id,'thread',id FROM threads WHERE worktree_id=OLD.entity_id"],
  ["checkout_heads", "SELECT id,'thread',id FROM threads WHERE workspace_id=OLD.entity_id AND worktree_id IS NULL"],
  ["thread_imports", "SELECT id,'thread',id FROM threads WHERE id=OLD.entity_id"],
]);

function dependencyEvent(table: string, op: Operation, row: string): Event | undefined {
  if (!dependentEntities.has(table)) return;
  const event: Event = { action: "dependency", kind: `'${table}'`, entity: row + ".id" };

  if (table === "thread_imports" || table === "background_task_notes") event.entity = row + ".thread_id";

  if (table === "checkout_heads") event.entity = row + ".workspace_id";

  if (table === "background_task_notes") event.related = row + ".turn_id";

  if (table === "interaction_requests") event.related = row + ".question_call_id";

  if (table === "turns" && op === "UPDATE") event.when = changed("status", "model");

  if (table === "threads" && op === "UPDATE") {
    // The PG purge guard redacts NEW before dependency triggers see it.
    const title = "CASE WHEN OLD.purged_at IS NULL THEN NEW.title ELSE '' END";
    const settings = "CASE WHEN OLD.purged_at IS NULL THEN NEW.settings ELSE '{}' END";
    event.when = `(${changed("provider", "provider_profile_id", "project_id", "worker_id")}
      OR OLD.title IS NOT (${title}) OR ${jsonChanged("OLD.settings", settings)})`;
  }

  return event;
}

function capture(event: Event) {
  const columns = [
    `'${event.action}'`,
    event.kind,
    event.thread ?? "NULL",
    event.owner ?? "NULL",
    event.entity ?? "NULL",
    event.related ?? "NULL",
  ];

  return `INSERT INTO canopy_replication_pending(action,kind,thread_id,owner_user_id,entity_id,related_id)
    SELECT ${columns.join(",")}${event.when ? " WHERE " + event.when : ""};`;
}

const tables = new Set([
  ...childEntities.keys(),
  ...dependentEntities.keys(),
  "projects",
  "project_workspaces",
  "workers",
  "worker_configs",
  "computer_peers",
  "config_items",
]);

const triggers: string[] = [];

for (const table of tables) {
  for (const op of operations) {
    const row = op === "DELETE" ? "OLD" : "NEW";
    const events = [baseEvent(table, op, row), dependencyEvent(table, op, row)].flatMap((e) => (e ? [capture(e)] : []));

    const adjustment =
      op === "UPDATE" && ["threads", "turns", "schedules"].includes(table)
        ? `WHEN NOT EXISTS (SELECT 1 FROM canopy_replication_adjustments a WHERE a.table_name='${table}' AND a.entity_id=NEW.id)`
        : "";

    if (events.length)
      triggers.push(`CREATE TRIGGER replication_${table}_${op.toLowerCase()} AFTER ${op} ON ${table} ${adjustment}
      BEGIN ${events.join("\n")} END;`);
  }
}

for (const [table, select] of dependentEntities) {
  triggers.push(`CREATE TRIGGER canopy_replication_dependents_${table} AFTER DELETE ON canopy_replication_pending
    WHEN OLD.action='dependency' AND OLD.kind='${table}'
    BEGIN INSERT INTO canopy_replication_touch ${select}; END;`);
}

export const replicationBindings = triggers.join("\n");
