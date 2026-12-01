import { expect, test } from "bun:test";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { messengerAccounts } from "./store-accounts.ts";
import { messengerOutbound } from "./store-outbound.ts";
import type { AccountLease } from "./types.ts";

test("a competing messenger connection recovers a sending row after expiry without replaying it", async () => {
  const file = join(tempDir("canopy-messenger-recovery-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });
  const first = ManagedRuntime.make(sqliteLayer(file));
  const second = ManagedRuntime.make(sqliteLayer(file));
  const owner = Bun.randomUUIDv7();
  const account = Bun.randomUUIDv7();
  const bot = Bun.randomUUIDv7();
  const route = Bun.randomUUIDv7();
  const conversation = Bun.randomUUIDv7();
  const turn = Bun.randomUUIDv7();
  const outgoing = Bun.randomUUIDv7();
  const key = Buffer.alloc(32);
  const now = new Date("2030-01-01T00:00:00.000Z");
  const expired = new Date(now.getTime() + 30_000);
  const accounts = (sql: SqlClient.SqlClient) => messengerAccounts(sql, key);
  const outbound = (sql: SqlClient.SqlClient) => messengerOutbound(sql, accounts(sql));

  const claim = (holder: string, at: Date) =>
    SqlClient.SqlClient.use((sql) => accounts(sql).claimAccount(owner, account, holder, at));

  const poll = (lease: AccountLease, at: Date) =>
    SqlClient.SqlClient.use((sql) => outbound(sql).outbound(owner, lease, at));

  try {
    await first.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO users(id,email,display_name,role) VALUES (${owner},'owner@example.org','owner','user')`;
            yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
        VALUES (${bot},${owner},'bot','{}','codex','native')`;
            yield* sql`INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials,status)
        VALUES (${account},${owner},'slack','slack','workspace',${Buffer.from("fixture")},'connected')`;
            yield* sql`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids)
        VALUES (${route},${owner},${bot},${account},'["CCHANNEL"]','["UAUTHOR"]')`;
            yield* sql`INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until)
        VALUES (${conversation},${route},'CCHANNEL','1.1',${expired})`;
            yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input,status,conversation_id)
        VALUES (${turn},${bot},'inbound','hello','completed',${conversation})`;
            yield* sql`INSERT INTO messenger_outbound(id,account_id,conversation_id,turn_id,channel_id,thread_id,text,available_at)
        VALUES (${outgoing},${account},${conversation},${turn},'CCHANNEL','1.1','reply',${now})`;
          }),
        ),
      ),
    );
    const contenders = await Promise.all([first.runPromise(claim("a", now)), second.runPromise(claim("b", now))]);
    const winners = contenders.filter((lease) => lease !== undefined);
    expect(winners).toHaveLength(1);
    const original = winners[0]!;
    const batches = await Promise.all([first.runPromise(poll(original, now)), second.runPromise(poll(original, now))]);
    expect(batches.flat().map((row) => row.id)).toEqual([outgoing]);

    const replacement = await second.runPromise(claim("replacement", expired));
    expect(replacement).toBeDefined();
    expect(replacement!.token).not.toBe(original.token);
    await expect(
      first.runPromise(
        SqlClient.SqlClient.use((sql) =>
          outbound(sql).settleOutbound(owner, original, outgoing, { sent: true }, expired),
        ),
      ),
    ).rejects.toThrow("Messenger lease lost");
    expect(await second.runPromise(poll(replacement!, expired))).toEqual([]);
    expect(await second.runPromise(poll(replacement!, expired))).toEqual([]);

    const recovered = await second.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{ status: string; notices: number }>`SELECT status,(SELECT count(*) FROM bot_messages WHERE bot_id=${bot}
        AND message_key='notify') AS notices FROM messenger_outbound WHERE id=${outgoing}`,
      ),
    );

    expect(recovered).toEqual([{ status: "uncertain", notices: 1 }]);
  } finally {
    await Promise.all([first.dispose(), second.dispose()]);
  }
});
