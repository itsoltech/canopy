import { decryptSecret, encryptSecret } from "@canopy/db/secrets";
import { createHmac } from "node:crypto";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";

const credentials = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)));

/** Separate the provider credential envelope from other gateway secrets and bind it to the exact public settings. */
export function poolCredentialsStore(sql: SqlClient.SqlClient, root: Buffer) {
  function key(owner: string, pool: string, config: string) {
    return createHmac("sha256", root)
      .update(JSON.stringify(["canopy/pool-credentials/v1", owner.toLowerCase(), pool, config]))
      .digest();
  }

  return {
    writePoolConfiguration(
      owner: string,
      pool: string,
      revision: string,
      config: string,
      values: Record<string, string>,
    ) {
      const sealed = encryptSecret(key(owner, pool, config), JSON.stringify(values));

      return sql`INSERT INTO worker_pool_configurations(owner_user_id,pool_id,revision,config,credentials)
        VALUES (${owner},${pool},${revision},${config},${sealed})
        ON CONFLICT(owner_user_id,pool_id) DO UPDATE SET
          revision=excluded.revision,config=excluded.config,credentials=excluded.credentials`;
    },

    readPoolCredentials(owner: string, pool: string, config: string) {
      return Effect.gen(function* () {
        const [row] = yield* sql<{ credentials: Uint8Array }>`SELECT credentials FROM worker_pool_configurations
          WHERE owner_user_id=${owner} AND pool_id=${pool} AND config=${config}`;

        if (!row) return;

        return credentials(decryptSecret(key(owner, pool, config), row.credentials));
      });
    },
  };
}
