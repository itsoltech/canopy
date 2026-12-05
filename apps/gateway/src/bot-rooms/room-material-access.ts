import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { uuidSet } from "../store/storage-sql.ts";
import { currentRoomMaterial, type RoomMaterialRow } from "./room-materials.ts";

/** Include dependencies of published room reports admitted to this job's input. */
export function inheritRoomMaterialReads(
  sql: SqlClient.SqlClient,
  owner: string,
  job: string,
  sources: readonly string[],
) {
  if (!sources.length) return Effect.void;

  return sql`INSERT OR IGNORE INTO room_material_reads(job_id,material_id)
    SELECT dest.id,reads.material_id FROM bot_room_jobs dest JOIN bot_rooms r ON r.id=dest.room_id AND r.epoch=dest.epoch
    JOIN bot_room_jobs src ON src.room_id=dest.room_id AND src.epoch=dest.epoch
    JOIN room_material_reads reads ON reads.job_id=src.id
    WHERE dest.id=${job} AND r.owner_user_id=${owner} AND src.id IN (${uuidSet(sql, sources)})`.pipe(Effect.asVoid);
}

/** Use in the same transaction that hands off work or publishes a derived report. */
export function roomMaterialReadsCurrent(sql: SqlClient.SqlClient, owner: string, job: string) {
  return Effect.gen(function* () {
    const records = yield* sql<(RoomMaterialRow & { in_scope: number }) | { id: null }>`SELECT m.*,
      (m.room_id=j.room_id AND m.epoch=j.epoch) AS in_scope
      FROM bot_room_jobs j JOIN bot_rooms r ON r.id=j.room_id AND r.epoch=j.epoch
      LEFT JOIN room_material_reads reads ON reads.job_id=j.id LEFT JOIN room_materials m ON m.id=reads.material_id
      WHERE j.id=${job} AND r.owner_user_id=${owner} AND NOT r.archived`;

    if (!records.length) return false;

    for (const row of records) {
      if (row.id !== null && (!row.in_scope || !(yield* currentRoomMaterial(sql, owner, row)))) return false;
    }

    return true;
  });
}
