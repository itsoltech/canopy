import { Effect } from "effect";
import { ident, keySql, staged, publicTable, type Database, type SelectedTable } from "@canopy/consolidation/catalog";
import { consolidationError } from "@canopy/consolidation/types";

const suspended = new Map(
  Object.entries({
    threads: [
      "threads_before_update",
      "threads_require_parent",
      "threads_require_fork",
      "threads_set_fork_point",
      "threads_require_preparation",
      "threads_worktree_placement_insert",
      "thread_sandbox_profile_derivation_insert",
      "require_available_thread_branch_insert",
    ],
    turns: [
      "turns_admission_insert",
      "turns_bind_executor_insert",
      "turns_import_gate",
      "bot_trigger_turn_finished",
      "bot_trigger_schedule_finished",
    ],
    goals: ["goals_admission_insert"],
    schedules: ["schedules_admission_insert"],
    worker_configs: ["worker_configs_history_insert", "worker_configs_history_update"],
    bot_turns: ["capture_slack_turn_epoch"],
    bot_channel_routes: ["sync_slack_route_context_insert", "sync_slack_route_context"],
    interaction_requests: ["bot_trigger_needs_input"],
    pr_check_notes: ["bot_trigger_pr_checks"],
    schedule_runs: ["bot_trigger_schedule_run_insert", "bot_trigger_schedule_run_update"],
    memory_habits: ["bot_trigger_habit_insert", "bot_trigger_habit_update"],
  }),
);

interface NativeTrigger {
  name: string;
  sql: string;
  tbl_name: string;
}

export interface SqliteAdmission {
  sqlite: readonly NativeTrigger[];
  temporary: readonly string[];
}

export function pauseSqliteAdmission(sql: Database, tables: readonly SelectedTable[]) {
  return Effect.gen(function* () {
    const names = new Set(tables.flatMap((t) => suspended.get(t.name) ?? []));

    const triggers =
      yield* sql<NativeTrigger>`SELECT name,sql,tbl_name FROM main.sqlite_schema WHERE type='trigger' ORDER BY rowid`;

    const affected = new Set(triggers.filter((t) => names.has(t.name)).map((t) => t.tbl_name));
    const retained = triggers.filter((t) => affected.has(t.tbl_name));

    for (const name of names) {
      if (!triggers.some((t) => t.name === name))
        return yield* Effect.fail(consolidationError("A historical import trigger differs from the supported schema."));
      yield* sql.unsafe("DROP TRIGGER main." + ident(name));
    }

    // SQLite combines transfer/move admission with the live-only guards above.
    // Keep transfer/move checks for rows whose other historical placement checks are suspended.
    const temporary: string[] = [];

    for (const { name } of tables.filter((t) => ["threads", "turns", "goals", "schedules"].includes(t.name))) {
      const trigger = "cc_admit_" + name;
      temporary.push(trigger);
      const parent = name === "threads" ? "NEW.parent_thread_id" : "NEW.thread_id";
      const move = name === "goals" ? "" : " OR moved_to IS NOT NULL";
      yield* sql.unsafe(`CREATE TEMP TRIGGER ${ident(trigger)} BEFORE INSERT ON main.${ident(name)}
        WHEN EXISTS(SELECT 1 FROM threads WHERE id=${parent} AND (transfer_pending_id IS NOT NULL${move}))
        BEGIN SELECT RAISE(ABORT,'Thread transfer or move is active'); END`);
    }

    yield* sql`PRAGMA defer_foreign_keys=ON`;

    return { sqlite: retained, temporary };
  });
}

export function resumeSqliteAdmission(sql: Database, changes: SqliteAdmission) {
  return Effect.gen(function* () {
    const invalid = yield* sql`SELECT 1 FROM pragma_foreign_key_check LIMIT 1`;

    if (invalid.length)
      return yield* Effect.fail(consolidationError("The consolidated rows violate a target foreign key."));

    for (const name of changes.temporary) yield* sql.unsafe("DROP TRIGGER temp." + ident(name));

    // Restore the relative creation order on each affected table, including its retained triggers.
    for (const trigger of changes.sqlite) yield* sql.unsafe("DROP TRIGGER IF EXISTS main." + ident(trigger.name));

    for (const trigger of changes.sqlite) yield* sql.unsafe(trigger.sql);
  });
}

export function sqliteChoices(sql: Database, decisions: string) {
  return Effect.gen(function* () {
    yield* sql`CREATE TEMP TABLE cc_choices(table_name TEXT,source_key TEXT,choice TEXT,PRIMARY KEY(table_name,source_key))`;
    yield* sql`INSERT INTO temp.cc_choices SELECT value->>'table_name',value->>'source_key',value->>'choice' FROM json_each(${decisions})`;
  });
}

export function sqliteGrants(sql: Database, owner: string) {
  return Effect.gen(function* () {
    for (const [table, choice] of [
      ["main.connector_project_grants", "source"],
      ["temp.cc_connector_project_grants", "target"],
    ] as const) {
      yield* sql`DELETE FROM ${sql.unsafe(table)} WHERE account_id IN(SELECT m.target_id FROM temp.cc_merge m JOIN temp.cc_choices c
        USING(table_name,source_key) WHERE m.table_name='connector_accounts' AND c.choice=${choice})`;
    }

    yield* sql`UPDATE temp.cc_connector_project_grants AS g SET project_id=i.global_id FROM main.config_items i
      WHERE i.owner_user_id=${owner} AND i.kind='project' AND i.unsupported='' AND i.local_id=g.project_id AND canopy_uuid(i.global_id)`;
  });
}

export function sqliteSequences(sql: Database, tables: readonly SelectedTable[]) {
  return Effect.gen(function* () {
    for (const { name, sequence } of tables) {
      if (!sequence) continue;
      const field = ident(sequence);
      const stage = staged(name, sql);
      const mapping = ident("cc_sequence_" + name);
      yield* sql.unsafe(
        `CREATE TEMP TABLE ${mapping} AS SELECT __source_key,${field} AS old_seq,
        max(coalesce((SELECT seq FROM main.sqlite_sequence WHERE name=?),0),coalesce((SELECT max(${field}) FROM ${publicTable(name, sql)}),0))
          + row_number() OVER (ORDER BY ${field},__source_key) AS new_seq FROM ${stage}`,
        [name],
      );
      yield* sql.unsafe(
        `UPDATE ${stage} AS s SET ${field}=m.new_seq FROM temp.${mapping} m WHERE m.__source_key=s.__source_key`,
      );

      if (name === "bot_messages")
        yield* sql`UPDATE temp.cc_bots AS b SET last_read_seq=coalesce((
          SELECT max(m.new_seq) FROM temp.cc_sequence_bot_messages m JOIN temp.cc_bot_messages s USING(__source_key)
          WHERE s.bot_id=b.id AND m.old_seq<=b.last_read_seq),0)`;
    }

    yield* sql`WITH revisions AS MATERIALIZED(SELECT __source_key,
      (SELECT value FROM main.canopy_sqlite_counters WHERE name='agent_memory_revision')+row_number() OVER (ORDER BY __source_key) AS rev
      FROM temp.cc_agent_memory_scopes) UPDATE temp.cc_agent_memory_scopes AS s SET revision=r.rev FROM revisions r WHERE s.__source_key=r.__source_key`;
    yield* sql`UPDATE main.canopy_sqlite_counters SET value=value+(SELECT count(*) FROM temp.cc_agent_memory_scopes)
      WHERE name='agent_memory_revision'`;
  });
}

export function sqliteWriteTable(sql: Database, table: SelectedTable, conflict: string) {
  return Effect.gen(function* () {
    const { merge, name, written } = table;

    const dest = publicTable(name, sql),
      stage = staged(name, sql);

    if (merge)
      yield* sql
        .unsafe(
          `UPDATE ${dest} AS d SET ${merge.update.map((c) => ident(c) + "=s." + ident(c)).join(",")}
      FROM ${stage} s JOIN temp.cc_choices c ON c.table_name=? AND c.source_key=s.__source_key
      JOIN temp.cc_merge m USING(table_name,source_key) WHERE c.choice='source' AND ${keySql("d", table)}=m.target_key`,
          [name],
        )
        .pipe(
          Effect.mapError(() =>
            consolidationError("Could not apply an approved configuration choice in " + name + "."),
          ),
        );
    yield* sql
      .unsafe(
        `INSERT INTO ${dest}(${written.map(ident).join(",")})
      SELECT ${written.map((c) => "s." + ident(c)).join(",")} FROM ${stage} s WHERE NOT EXISTS(
        SELECT 1 FROM temp.cc_choices c WHERE c.table_name=? AND c.source_key=s.__source_key)
      ORDER BY s.__source_key ${conflict}`,
        [name],
      )
      .pipe(
        Effect.mapError(() => consolidationError("Could not import " + name + ". The transaction was rolled back.")),
      );
  });
}
