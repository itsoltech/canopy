import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "../store/errors.ts";
import type { DiscordIdentity } from "./discord-controls.ts";
import { isSqlite } from "./sql.ts";

export function discordOwners(sql: SqlClient.SqlClient) {
  return {
    discordOwner: (owner: string, accountId: string) =>
      Effect.gen(function* () {
        if (!isSqlite(sql)) return undefined;

        const [user] = yield* sql<DiscordIdentity>`SELECT d.discord_user_id AS id,d.name
          FROM discord_account_owners d JOIN messenger_accounts a
            ON a.id=d.account_id AND a.owner_user_id=d.owner_user_id
          WHERE a.owner_user_id=${owner} AND a.id=${accountId} AND a.deleted_at IS NULL
            AND a.provider='discord' AND a.external_id='discord:' || d.bot_user_id`;

        return user;
      }),
    setDiscordOwner: (owner: string, accountId: string, botUserId: string, user: DiscordIdentity | undefined) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!isSqlite(sql)) return yield* Effect.fail(new Invalid("Discord pairing requires SQLite."));

          // BEGIN IMMEDIATE prevents an account change between validation and the write.
          const [account] = yield* sql<{ id: string; owner_user_id: string }>`SELECT id,owner_user_id
            FROM messenger_accounts WHERE id=${accountId} AND owner_user_id=${owner} AND deleted_at IS NULL
              AND provider='discord' AND external_id=${"discord:" + botUserId} AND (enabled OR ${!user})`;

          if (!account) return yield* Effect.fail(new NotFound("Discord account not found"));

          if (!user) {
            yield* sql`DELETE FROM discord_account_owners
              WHERE account_id=${account.id} AND owner_user_id=${account.owner_user_id}`;

            return;
          }

          if (user.id === botUserId)
            return yield* Effect.fail(new Invalid("Choose a Discord user other than the bot."));

          yield* sql`INSERT INTO discord_account_owners(account_id,owner_user_id,bot_user_id,discord_user_id,name)
            VALUES(${account.id},${account.owner_user_id},${botUserId},${user.id},${user.name})
            ON CONFLICT(account_id) DO UPDATE SET bot_user_id=excluded.bot_user_id,
              discord_user_id=excluded.discord_user_id,name=excluded.name`;
        }),
      ),
  };
}
