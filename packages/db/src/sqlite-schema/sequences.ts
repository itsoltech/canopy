import type { Database } from "bun:sqlite";

const sequenceTables = new Map([
  ["bot_channel_messages_id_seq", "bot_channel_messages"],
  ["bot_messages_seq_seq", "bot_messages"],
  ["connector_audit_id_seq", "connector_audit"],
  ["github_git_contexts_id_seq", "github_git_contexts"],
]);

/** Preserve the consumed high water mark even when the most recently issued rows were deleted. */
export function restoreSqliteSequence(db: Database, name: string, lastValue: bigint, isCalled: boolean) {
  if (lastValue < 1n || lastValue > 9223372036854775807n) throw new Error("Invalid PostgreSQL sequence value");
  const used = lastValue - (isCalled ? 0n : 1n);

  if (name === "agent_memory_revision") {
    db.query("UPDATE canopy_sqlite_counters SET value=? WHERE name=?").run(used, name);

    return;
  }

  const table = sequenceTables.get(name);

  if (!table) throw new Error(`Unrecognized PostgreSQL sequence ${name}`);
  // sqlite_sequence has no unique constraint. Update and insert atomically on import's connection.
  db.transaction(() => {
    // Automatically issued SQLite ROWIDs start above both the occupied maximum and sqlite_sequence.
    // A manually rewound PostgreSQL sequence could allocate unused lower IDs. Do not silently advance it.
    const top = db
      .query<{ occupied: bigint | null }, []>(`SELECT max(rowid) AS occupied FROM "${table}"`)
      .safeIntegers(true)
      .get()?.occupied;

    if (top !== undefined && top !== null && top > used)
      throw new Error(`PostgreSQL sequence ${name} falls below an occupied ID`);
    db.query("DELETE FROM sqlite_sequence WHERE name=?").run(table);
    db.query("INSERT INTO sqlite_sequence (name,seq) VALUES (?,?)").run(table, used);
  })();
}
