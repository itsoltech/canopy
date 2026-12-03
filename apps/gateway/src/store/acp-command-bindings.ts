import { isSqlite, uuidSet } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { InstanceConflict } from "./instance-checks.ts";
import { isRef, mergeEnv, type InstanceRow, type StoredOverrides, type StoredEnvVar } from "./instance-config.ts";
import { decryptSecret } from "@canopy/db/secrets";

type Definition = Pick<InstanceRow, "runtime" | "env">;

type Change = { id: string; before: StoredOverrides; after: StoredOverrides };

// A configurable agent chooses which variables locate its sessions. Credentials can be rotated independently.
const credential = /(?:^|_)(?:API_KEY|TOKEN|PASSWORD|CLIENT_SECRET|ACCESS_KEY_ID|SECRET_ACCESS_KEY)$/i;

const bindingEnv = (base: StoredEnvVar[], local?: StoredEnvVar[]) =>
  new Map(
    mergeEnv(base, local)
      .filter((v) => !credential.test(v.name))
      .map((v) => [v.name, v.value]),
  );

function sameCommand(
  sql: SqlClient.SqlClient,
  key: Buffer,
  instance: InstanceRow,
  next: Definition,
  before?: StoredOverrides,
  after = before,
) {
  return Effect.gen(function* () {
    const args = before?.launchArgs ?? instance.runtime.launchArgs ?? [];
    const nextArgs = after?.launchArgs ?? next.runtime.launchArgs ?? [];

    if (
      (before?.binaryPath ?? instance.runtime.binaryPath) !== (after?.binaryPath ?? next.runtime.binaryPath) ||
      args.length !== nextArgs.length ||
      args.some((arg, i) => arg !== nextArgs[i])
    )
      return false;

    const left = bindingEnv(instance.env, before?.env);
    const right = bindingEnv(next.env, after?.env);

    if (left.size !== right.size) return false;
    const changed: [StoredEnvVar["value"], StoredEnvVar["value"]][] = [];

    for (const [name, value] of left) {
      const replacement = right.get(name);

      if (replacement === undefined) return false;

      if (value === replacement || (isRef(value) && isRef(replacement) && value.secretRef === replacement.secretRef))
        continue;

      if (!isRef(value) && !isRef(replacement)) return false;
      changed.push([value, replacement]);
    }

    if (!changed.length) return true;

    // A storage selector may itself be encrypted. Re-entering the same value creates a new reference.
    const refs = changed
      .flat()
      .filter(isRef)
      .map((v) => v.secretRef);

    const rows = yield* sql<{ id: string; ciphertext: Uint8Array }>`SELECT id,ciphertext FROM secrets
      WHERE owner_user_id=${instance.created_by ?? null} AND id IN (${uuidSet(sql, refs)})`;

    const secrets = new Map(rows.map((row) => [row.id, decryptSecret(key, row.ciphertext)]));
    const resolve = (value: StoredEnvVar["value"]) => (isRef(value) ? secrets.get(value.secretRef) : value);

    return changed.every(([a, b]) => resolve(a) !== undefined && resolve(a) === resolve(b));
  });
}

/** The caller locks the profile row before changing an executable, its environment, or an assignment. */
export function protectAcpCommand(
  sql: SqlClient.SqlClient,
  key: Buffer,
  instance: InstanceRow,
  next?: Definition,
  worker?: Change,
) {
  if (instance.harness !== "acp") return Effect.void;

  return Effect.gen(function* () {
    if (next && (yield* sameCommand(sql, key, instance, next, worker?.before, worker?.after))) return;
    const id = instance.id;

    // A transfer of a later Claude/Codex session leaves an old ACP session on its original worker.
    const retained = yield* sql<{ overrides: StoredOverrides }>`WITH bindings AS (
      SELECT t.id AS thread_id,${isSqlite(sql) ? sql`NULL` : sql`NULL::timestamptz`} AS at FROM threads t WHERE t.provider='acp' AND t.provider_profile_id=${id}
      UNION ALL SELECT u.thread_id,coalesce(u.started_at,u.queued_at) FROM turns u
        WHERE u.provider='acp' AND u.provider_profile_id=${id}
        OR (u.status='queued' AND u.withdrawn IS NULL AND u.rewind_id IS NULL
          AND u.provider_switch->>'provider'='acp' AND u.provider_switch->>'profileId'=${id})
      UNION ALL SELECT s.thread_id,s.created_at FROM thread_provider_switches s WHERE s.state IN ('preparing','completed')
        AND ((s.source_provider='acp' AND s.source_profile_id=${id}) OR (s.target_provider='acp' AND s.target_profile_id=${id}))
      UNION ALL SELECT r.thread_id,r.created_at FROM thread_rewinds r WHERE r.status<>'failed'
        AND ((r.source_binding->>'provider'='acp' AND r.source_binding->>'profileId'=${id})
          OR (r.replacement_binding->>'provider'='acp' AND r.replacement_binding->>'profileId'=${id}))
    ), hosts AS (
      SELECT DISTINCT coalesce((SELECT x.source_worker_id FROM thread_transfers x WHERE ${isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM json_each(x.family) WHERE value=t.id)` : sql`x.family @> ARRAY[t.id]`}
        AND x.state IN ('committed','done') AND x.created_at>b.at ORDER BY x.created_at LIMIT 1),t.worker_id) AS worker_id FROM bindings b JOIN threads t ON t.id=b.thread_id
      WHERE t.owner_user_id=${instance.created_by ?? null} AND t.purged_at IS NULL
    ) SELECT coalesce(a.overrides,'{}') AS overrides FROM hosts h LEFT JOIN provider_instance_workers a
      ON a.worker_id=h.worker_id AND a.harness='acp' AND a.instance_id=${id}
      ${worker ? sql`WHERE h.worker_id=${worker.id}` : sql``}`.pipe(Effect.map(jsonRows(sql, "overrides")));

    for (const row of retained) {
      if (next && !worker && (yield* sameCommand(sql, key, instance, next, row.overrides))) continue;

      return yield* Effect.fail(
        new InstanceConflict(
          "A retained thread uses this ACP command and its session environment. Create another instance and switch the thread to it.",
        ),
      );
    }
  });
}
