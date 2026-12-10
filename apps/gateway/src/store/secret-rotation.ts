import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { envelopeKeyId, type SecretContext } from "@canopy/db/secrets";
import type { SecretsKeyRing } from "./secrets-key-ring.ts";

/** Columns sealed through the key ring. Each row is bound to its table, column and primary key. */
export const RING_SEALED_TABLES = ["project_secrets", "project_logins"] as const;

export type RingSealedTable = (typeof RING_SEALED_TABLES)[number];

/** Project ids compare case-insensitively in SQLite, so the context uses the canonical lower-case form. */
export function projectCredentialContext(table: RingSealedTable, projectId: string, name: string): SecretContext {
  return { table, column: "ciphertext", rowId: [projectId.toLowerCase(), name] };
}

interface SealedRow {
  project_id: string;
  name: string;
  ciphertext: Uint8Array;
}

export interface SecretKeyCounts {
  readonly table: RingSealedTable;
  /** Rows per key ID; `env-v1` counts the v1 envelopes under CANOPY_SECRETS_KEY. */
  readonly keys: Readonly<Record<string, number>>;
}

export interface SecretRotationReport {
  readonly table: RingSealedTable;
  readonly activeKeyId: string;
  readonly rewritten: number;
  readonly current: number;
  /** Rows changed by the running gateway meanwhile; run the rotation again. */
  readonly changed: number;
  /** Rows no configured key opens; they stay as they are. */
  readonly unreadable: number;
}

const rows = (sql: SqlClient.SqlClient, table: RingSealedTable) =>
  sql<SealedRow>`SELECT project_id,name,ciphertext FROM ${sql.unsafe(table)} ORDER BY project_id,name`;

/** Counts sealed rows per key ID without opening them. */
export function inspectSealedSecrets(sql: SqlClient.SqlClient) {
  return Effect.forEach(RING_SEALED_TABLES, (table) =>
    Effect.map(rows(sql, table), (found): SecretKeyCounts => {
      const keys: Record<string, number> = {};

      for (const row of found) {
        const id = envelopeKeyId(row.ciphertext);
        keys[id] = (keys[id] ?? 0) + 1;
      }

      return { table, keys };
    }),
  );
}

function rotateTable(sql: SqlClient.SqlClient, ring: SecretsKeyRing, table: RingSealedTable) {
  return Effect.gen(function* () {
    const counts = { rewritten: 0, current: 0, changed: 0, unreadable: 0 };

    for (const row of yield* rows(sql, table)) {
      if (ring.isCurrent(row.ciphertext)) {
        counts.current++;
        continue;
      }

      const context = projectCredentialContext(table, row.project_id, row.name);
      let next: Buffer;

      try {
        next = ring.seal(ring.open(row.ciphertext, context), context);
      } catch {
        counts.unreadable++;
        continue;
      }

      // Compare-and-swap: a value saved by the gateway in the meantime wins.
      const updated = yield* sql`UPDATE ${sql.unsafe(table)} SET ciphertext=${next},key_id=${ring.activeKeyId}
        WHERE project_id=${row.project_id} AND name=${row.name} AND ciphertext=${row.ciphertext} RETURNING name`;

      if (updated.length) counts.rewritten++;
      else counts.changed++;
    }

    return { table, activeKeyId: ring.activeKeyId, ...counts } satisfies SecretRotationReport;
  });
}

/** Re-seals every ring-sealed row that is not on the active key yet. Never returns or logs a value. */
export function rotateSealedSecrets(sql: SqlClient.SqlClient, ring: SecretsKeyRing) {
  return Effect.forEach(RING_SEALED_TABLES, (table) => rotateTable(sql, ring, table));
}
