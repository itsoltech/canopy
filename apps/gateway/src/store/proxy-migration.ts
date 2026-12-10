import { jsonRows } from "../sql-values.ts";
import { rowLock, isSqlite } from "./storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { InstanceRow, AssignmentRow, SecretRef } from "./instance-config.ts";
import { proxyFingerprint, proxyOptions, proxyRecords, proxyRoot } from "./proxy-records.ts";
import { Invalid } from "./store.ts";

/** Runs inside the instance sync transaction; advisory lock serializes startup and legacy API writes. */
export function migrateProxies(sql: SqlClient.SqlClient, key: Buffer, fallbackOwner: string) {
  const records = proxyRecords(sql, key);

  // A worker's own key gets a proxy of its own: never shared, never reused by an instance.
  const ensure = (owner: string, baseUrl: string, ref: SecretRef | null, name: string, workerScoped = false) =>
    Effect.gen(function* () {
      const root = yield* Effect.try({
        try: () => proxyRoot(baseUrl),
        catch: () => new Invalid("An existing endpoint URL is invalid"),
      });

      const plaintext = yield* records.secret(owner, ref?.secretRef ?? null);
      const fingerprint = proxyFingerprint(key, root, plaintext);

      const existing = (yield* sql<{
        id: string;
      }>`SELECT id FROM proxies WHERE owner_user_id = ${owner} AND kind = 'cliproxyapi' AND fingerprint = ${fingerprint}
        AND worker_scoped = ${workerScoped} ORDER BY created_at LIMIT 1`)[0];

      if (existing) return existing.id;
      const id = Bun.randomUUIDv7();
      yield* sql`INSERT INTO proxies (id, owner_user_id, name, kind, base_url, secret_id, fingerprint, codex, worker_scoped)
      VALUES (${id}, ${owner}, ${name.slice(0, 80) || "Migrated proxy"}, 'cliproxyapi', ${root}, ${ref?.secretRef ?? null},
        ${fingerprint}, ${JSON.stringify(proxyOptions())}, ${workerScoped})`;
      yield* records.audit(owner, id, "proxy.migrated");

      return id;
    });

  return Effect.gen(function* () {
    if (!isSqlite(sql)) yield* sql`SELECT pg_advisory_xact_lock(57421957)`;

    const instances = yield* sql<
      InstanceRow & { created_by: string | null }
    >`SELECT * FROM provider_instances WHERE kind = 'endpoint' AND proxy_id IS NULL ORDER BY harness, id ${rowLock(sql)}`.pipe(
      Effect.map(jsonRows(sql, "api_key")),
    );

    for (const instance of instances) {
      const ownerRow = instance.api_key
        ? (yield* sql<{
            owner_user_id: string | null;
          }>`SELECT owner_user_id FROM secrets WHERE CAST(id AS TEXT) = ${instance.api_key.secretRef}`)[0]
        : undefined;

      const owner = instance.created_by ?? ownerRow?.owner_user_id ?? fallbackOwner;
      const id = yield* ensure(owner, instance.base_url, instance.api_key, instance.label);
      yield* sql`UPDATE provider_instances SET proxy_id = ${id}, created_by = coalesce(created_by, ${owner})
        WHERE harness = ${instance.harness} AND id = ${instance.id}`;
    }

    const overrides = yield* sql<
      AssignmentRow & { base_url: string; api_key: SecretRef | null; owner_user_id: string | null; label: string }
    >`
      SELECT w.*, i.base_url, i.api_key, d.owner_user_id, i.label FROM provider_instance_workers w
      JOIN provider_instances i ON i.harness = w.harness AND i.id = w.instance_id JOIN workers d ON d.id = w.worker_id
      WHERE w.proxy_id IS NULL AND i.kind = 'endpoint' AND ${isSqlite(sql) ? sql`(json_type(w.overrides,'$.baseUrl') IS NOT NULL OR json_type(w.overrides,'$.apiKey') IS NOT NULL)` : sql`(w.overrides ? 'baseUrl' OR w.overrides ? 'apiKey')`} ${rowLock(sql, sql`FOR UPDATE OF w`)}`.pipe(
      Effect.map(jsonRows(sql, "overrides", "api_key")),
    );

    for (const row of overrides) {
      const id = yield* ensure(
        row.owner_user_id ?? fallbackOwner,
        row.overrides.baseUrl ?? row.base_url,
        row.overrides.apiKey ?? row.api_key,
        row.label,
        true,
      );

      yield* sql`UPDATE provider_instance_workers SET proxy_id = ${id}, overrides = ${isSqlite(sql) ? sql`json_remove(overrides,'$.baseUrl','$.apiKey')` : sql`overrides - 'baseUrl' - 'apiKey'`}
        WHERE harness = ${row.harness} AND instance_id = ${row.instance_id} AND worker_id = ${row.worker_id}`;
    }
  });
}
