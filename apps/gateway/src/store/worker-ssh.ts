import { databaseNow, rowLock } from "./storage-sql.ts";
import { SECRETS_KEY_ID } from "@canopy/db/secrets";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export type SshKeyRow = { public_key: string; private_key: Uint8Array };

/** The owner's install key; `generate` makes an encrypted pair when none exists or on rotation. */
export function ownerSshKey(owner: string, rotate: boolean, generate: () => SshKeyRow) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`SELECT id FROM users WHERE id = ${owner} ${rowLock(sql)}`;

        const existing =
          yield* sql<SshKeyRow>`SELECT public_key, private_key FROM worker_ssh_keys WHERE owner_user_id = ${owner}`;

        if (existing[0] && !rotate) return existing[0];
        const key = generate();
        yield* sql`INSERT INTO worker_ssh_keys (owner_user_id, public_key, private_key, key_id)
          VALUES (${owner}, ${key.public_key}, ${key.private_key}, ${SECRETS_KEY_ID})
          ON CONFLICT (owner_user_id) DO UPDATE SET public_key = excluded.public_key, private_key = excluded.private_key,
          key_id = excluded.key_id, created_at = ${databaseNow(sql)}`;
        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${rotate ? "worker.ssh.key.rotate" : "worker.ssh.key.create"}, 'user', ${owner})`;

        return key;
      }),
    );
  });
}

/** Trust a first-seen host fingerprint, then return the pinned one. */
export function pinnedSshHost(owner: string, target: { host: string; port: number }, fingerprint?: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (fingerprint) {
      const inserted = yield* sql`INSERT INTO worker_ssh_hosts (owner_user_id, host, port, fingerprint)
          VALUES (${owner}, ${target.host}, ${target.port}, ${fingerprint}) ON CONFLICT DO NOTHING RETURNING host`;

      if (inserted.length)
        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, 'worker.ssh.host.trust', 'user', ${owner})`;
    }

    const rows = yield* sql<{ fingerprint: string }>`SELECT fingerprint FROM worker_ssh_hosts
        WHERE owner_user_id = ${owner} AND host = ${target.host} AND port = ${target.port}`;

    return rows[0]?.fingerprint;
  });
}

/** An audit entry about the owner's own account. */
export const auditOwner = (owner: string, action: string) =>
  SqlClient.SqlClient.use(
    (sql) => sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id)
        VALUES (${Bun.randomUUIDv7()}, ${owner}, ${action}, 'user', ${owner})`,
  );
