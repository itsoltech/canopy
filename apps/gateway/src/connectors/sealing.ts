import { databaseNow } from "../store/storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { decryptSecret, encryptSecret } from "@canopy/db/secrets";
import { fail, oauthIdentityChanged, type AccountRow, type Credentials } from "./records.ts";

/** Sealed credentials: only this store encrypts and decrypts them. */
export function connectorSealing(sql: SqlClient.SqlClient, key: Buffer) {
  // SAFETY: only this store writes sealed columns: JSON of the declared type, encrypted with AES-256-GCM under
  // `key`. Decryption rejects any other ciphertext, so the plaintext is that JSON.
  const opened = <T>(sealed: Parameters<typeof decryptSecret>[1]): T => JSON.parse(decryptSecret(key, sealed)) as T;

  const unseal = (row: AccountRow): Credentials => (row.credentials ? opened<Credentials>(row.credentials) : {});

  const seal = (value: Credentials) => encryptSecret(key, JSON.stringify(value));

  const credentials = (row: AccountRow) =>
    Effect.gen(function* () {
      const value = unseal(row);
      const headers = { ...value.headers };

      for (const [name, ref] of Object.entries(row.legacy_headers)) {
        const secret = (yield* sql<{
          ciphertext: Uint8Array;
        }>`SELECT ciphertext FROM secrets WHERE id=${ref.secretRef} AND owner_user_id=${row.owner_user_id}`)[0];

        if (!secret) return yield* fail("Connector credentials unavailable");
        headers[name] = decryptSecret(key, secret.ciphertext);
      }

      return { ...value, headers };
    });

  const updateCredentials = (row: AccountRow, value: Credentials, status = row.status, advanceRevision = false) =>
    Effect.gen(function* () {
      if (row.connector_type === "github_repository")
        return yield* fail("Open GitHub in Canopy to manage agent access");

      if (row.connector_type === "slack") {
        const previous = unseal(row);

        const identityChanged = oauthIdentityChanged(previous, value);

        yield* sql`UPDATE messenger_accounts SET status='needs_authorization',lease_token=NULL,lease_until=NULL,revision=revision+1
        WHERE connector_account_id=${row.id} AND owner_user_id=${row.owner_user_id}
        AND ((CAST(${value.slackTeamId ?? null} AS TEXT) IS NOT NULL AND connector_team_id IS DISTINCT FROM ${value.slackTeamId ?? null})
          OR ${identityChanged})`;
      }

      yield* sql`UPDATE connector_accounts SET credentials=${seal(value)},legacy_headers='{}',status=${status},error=NULL,
      slack_team_id=COALESCE(${value.slackTeamId ?? null},slack_team_id),slack_refresh_attempt=NULL,slack_refresh_started_at=NULL,
      revision=revision+${advanceRevision ? 1 : 0},updated_at=${databaseNow(sql)} WHERE id=${row.id}`;
    });

  return { opened, unseal, seal, credentials, updateCredentials };
}
