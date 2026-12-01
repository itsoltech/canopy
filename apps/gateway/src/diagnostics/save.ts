import { toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";
import type { RollupRow } from "./downsample.ts";

/** Caller holds the home-state lock (SQLite holds the write transaction). */
export function saveDiagnostics(
  sql: SqlClient.SqlClient,
  owner: string,
  computer: string,
  rows: [RollupRow, ...RollupRow[]],
  hours: RollupRow[],
  minutes: { at: number }[],
  peers: ui.ComputerDiagnostics[],
  bytes: Uint8Array,
  persistedThrough: bigint,
) {
  if (!isSqlite(sql))
    return sql`WITH saved AS (
          INSERT INTO diagnostics_rollups ${sql.insert(rows)}
          ON CONFLICT (owner_user_id,computer_id,resolution,bucket_start) DO UPDATE
          SET payload=EXCLUDED.payload,compacted=EXCLUDED.compacted RETURNING bucket_start
        ), compacted AS (
          UPDATE diagnostics_rollups SET compacted=true
          WHERE owner_user_id=${owner}::uuid AND computer_id=${computer} AND resolution=60 AND NOT compacted
            AND date_trunc('hour',bucket_start)=ANY(${hours.map((row) => row.bucket_start)}::timestamptz[])
            AND NOT (bucket_start=ANY(${minutes.map((minute) => new Date(minute.at))}::timestamptz[]))
        ), peers_saved AS (
          INSERT INTO diagnostics_peer_cache(owner_user_id,computer_id,payload,received_at)
          SELECT ${owner}::uuid,p.node,decode(p.bytes,'hex'),to_timestamp(p.received::double precision/1000.0)
          FROM unnest(${peers.map((peer) => peer.computerId)}::text[],
            ${peers.map((peer) => Buffer.from(toBinary(ui.ComputerDiagnosticsSchema, peer)).toString("hex"))}::text[],
            ${peers.map((peer) => peer.receivedAtMs.toString())}::text[]) p(node,bytes,received)
          JOIN computer_peers c ON c.owner_user_id=${owner}::uuid AND c.node_id=p.node
          WHERE p.node IN (
            SELECT candidate.node FROM unnest(${peers.map((peer) => peer.computerId)}::text[]) candidate(node)
            LEFT JOIN diagnostics_peer_cache cached ON cached.owner_user_id=${owner}::uuid AND cached.computer_id=candidate.node
            ORDER BY (cached.computer_id IS NOT NULL AND cached.invalidated_at IS NULL) DESC,candidate.node
            LIMIT greatest(0,32-(SELECT count(*) FROM diagnostics_peer_cache WHERE owner_user_id=${owner}::uuid AND invalidated_at IS NULL)
              +(SELECT count(*) FROM diagnostics_peer_cache WHERE owner_user_id=${owner}::uuid AND invalidated_at IS NULL
                AND computer_id=ANY(${peers.map((peer) => peer.computerId)}::text[]))))
          ON CONFLICT(owner_user_id,computer_id) DO UPDATE SET payload=EXCLUDED.payload,received_at=EXCLUDED.received_at,invalidated_at=NULL
          WHERE diagnostics_peer_cache.received_at<EXCLUDED.received_at
            AND (diagnostics_peer_cache.invalidated_at IS NULL OR diagnostics_peer_cache.invalidated_at<EXCLUDED.received_at)
        ) INSERT INTO diagnostics_state(owner_user_id,computer_id,payload,persisted_through)
          SELECT ${owner}::uuid,${computer},${bytes},to_timestamp(${Number(persistedThrough)}/1000.0)
          WHERE EXISTS(SELECT 1 FROM saved)
          ON CONFLICT(owner_user_id,computer_id) DO UPDATE SET payload=EXCLUDED.payload,persisted_through=EXCLUDED.persisted_through`;

  return Effect.gen(function* () {
    yield* sql`INSERT INTO diagnostics_state(owner_user_id,computer_id,payload,persisted_through)
      VALUES(${owner},${computer},${bytes},${new Date(Number(persistedThrough))})
      ON CONFLICT(owner_user_id,computer_id) DO UPDATE SET payload=excluded.payload,persisted_through=excluded.persisted_through`;
    yield* sql`INSERT INTO diagnostics_rollups ${sql.insert(rows)}
      ON CONFLICT(owner_user_id,computer_id,resolution,bucket_start) DO UPDATE SET
      payload=excluded.payload,compacted=excluded.compacted`;

    for (const hour of hours) {
      yield* sql`UPDATE diagnostics_rollups SET compacted=true WHERE owner_user_id=${owner} AND computer_id=${computer}
        AND resolution=60 AND NOT compacted AND bucket_start>=${hour.bucket_start} AND bucket_start<${new Date(hour.bucket_start.getTime() + 3600000)}`;
    }

    // Refresh existing peers before admitting new ones. A stale overview must never undo a revocation.
    if (!peers.length) return;

    const active = yield* sql<{
      computer_id: string;
    }>`SELECT computer_id FROM diagnostics_peer_cache WHERE owner_user_id=${owner} AND invalidated_at IS NULL LIMIT 32`;

    const known = new Set(active.map((row) => row.computer_id));

    const ordered = [...peers].sort(
      (a, b) =>
        Number(known.has(b.computerId)) - Number(known.has(a.computerId)) ||
        a.computerId.localeCompare(b.computerId, "en"),
    );

    for (const peer of ordered) {
      if (!known.has(peer.computerId) && known.size >= 32) continue;

      const saved = yield* sql`INSERT INTO diagnostics_peer_cache(owner_user_id,computer_id,payload,received_at)
        SELECT ${owner},${peer.computerId},${toBinary(ui.ComputerDiagnosticsSchema, peer)},${new Date(Number(peer.receivedAtMs))}
        WHERE EXISTS(SELECT 1 FROM computer_peers WHERE owner_user_id=${owner} AND node_id=${peer.computerId})
        ON CONFLICT(owner_user_id,computer_id) DO UPDATE SET payload=excluded.payload,received_at=excluded.received_at,invalidated_at=NULL
        WHERE diagnostics_peer_cache.received_at<excluded.received_at
          AND (diagnostics_peer_cache.invalidated_at IS NULL OR diagnostics_peer_cache.invalidated_at<excluded.received_at)
        RETURNING computer_id`;

      if (saved.length) known.add(peer.computerId);
    }
  });
}
