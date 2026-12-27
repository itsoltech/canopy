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

  function networkKey(owner: string, revision: string) {
    return createHmac("sha256", root)
      .update(JSON.stringify(["canopy/pool-network/v1", owner.toLowerCase(), revision]))
      .digest();
  }

  function transportKey(owner: string, pool: string, generation: string) {
    return createHmac("sha256", root)
      .update(JSON.stringify(["canopy/pool-transport/v1", owner.toLowerCase(), pool, generation]))
      .digest();
  }

  return {
    sealPoolTransport(owner: string, pool: string, generation: string, value: string) {
      return Effect.sync(() => encryptSecret(transportKey(owner, pool, generation), value).toString("base64url"));
    },
    openPoolTransport(owner: string, pool: string, generation: string, value: string) {
      return Effect.sync(() => decryptSecret(transportKey(owner, pool, generation), Buffer.from(value, "base64url")));
    },
    writePoolNetwork(owner: string, revision: string, secret: string) {
      const sealed = encryptSecret(networkKey(owner, revision), secret);

      return sql`INSERT INTO worker_pool_network(owner_user_id, revision, credentials)
        VALUES (${owner}, ${revision}, ${sealed})
        ON CONFLICT(owner_user_id) DO UPDATE SET revision=excluded.revision, credentials=excluded.credentials`;
    },

    readPoolNetwork(owner: string) {
      return Effect.gen(function* () {
        const [row] = yield* sql<{ revision: string; credentials: Uint8Array }>`
          SELECT revision, credentials FROM worker_pool_network WHERE owner_user_id=${owner}`;

        if (!row) return;

        return decryptSecret(networkKey(owner, row.revision), row.credentials);
      });
    },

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
