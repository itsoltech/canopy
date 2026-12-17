import { expect, test } from "bun:test";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { messengerAccounts } from "./store-accounts.ts";
import { messengerOutbound } from "./store-outbound.ts";
import type { AccountLease, OutboundResult } from "./types.ts";

const key = Buffer.alloc(32);
const now = new Date("2030-01-01T00:00:00.000Z");
const expired = new Date(now.getTime() + 30_000);

/** One Slack reply route with a queued reply per entry of `queued`, due in that order. */
async function outbox(queued: number) {
  const file = join(tempDir("canopy-messenger-recovery-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });
  const first = ManagedRuntime.make(sqliteLayer(file));
  const second = ManagedRuntime.make(sqliteLayer(file));
  const owner = Bun.randomUUIDv7();
  const account = Bun.randomUUIDv7();
  const bot = Bun.randomUUIDv7();
  const route = Bun.randomUUIDv7();
  const conversation = Bun.randomUUIDv7();
  const replies = Array.from({ length: queued }, () => ({ turn: Bun.randomUUIDv7(), id: Bun.randomUUIDv7() }));
  const accounts = (sql: SqlClient.SqlClient) => messengerAccounts(sql, key);
  const outbound = (sql: SqlClient.SqlClient) => messengerOutbound(sql, accounts(sql));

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

          for (const [index, reply] of replies.entries()) {
            const due = new Date(now.getTime() - (queued - index) * 1000);
            yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input,status,conversation_id)
              VALUES (${reply.turn},${bot},${`inbound-${index}`},'hello','completed',${conversation})`;
            yield* sql`INSERT INTO messenger_outbound(id,account_id,conversation_id,turn_id,channel_id,thread_id,text,available_at)
              VALUES (${reply.id},${account},${conversation},${reply.turn},'CCHANNEL','1.1',${`reply ${index}`},${due})`;
          }
        }),
      ),
    ),
  );

  return {
    first,
    second,
    ids: replies.map((reply) => reply.id),
    claim: (holder: string, at: Date) =>
      SqlClient.SqlClient.use((sql) => accounts(sql).claimAccount(owner, account, holder, at)),
    poll: (lease: AccountLease, at: Date) => SqlClient.SqlClient.use((sql) => outbound(sql).outbound(owner, lease, at)),
    plan: (index: number) =>
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
        VALUES (${Bun.randomUUIDv7()},${replies[index]!.turn},'plan','{"source":"platform","name":"plan_slack_reply_retry"}',
          '{"delay_minutes":1}','completed','{"retry_if_access_denied_minutes":1}')`,
      ),
    settle: (lease: AccountLease, id: string, at: Date, result: OutboundResult = { sent: true }) =>
      SqlClient.SqlClient.use((sql) => outbound(sql).settleOutbound(owner, lease, id, result, at)),
    state: () =>
      SqlClient.SqlClient.use(
        (sql) => sql<{ status: string; notices: number }>`SELECT status,(SELECT count(*) FROM bot_messages
          WHERE bot_id=${bot} AND message_key='notify') AS notices FROM messenger_outbound ORDER BY available_at`,
      ),
    dispose: () => Promise.all([first.dispose(), second.dispose()]),
  };
}

test("a competing messenger connection recovers a sending row after expiry without replaying it", async () => {
  const f = await outbox(1);
  const [outgoing] = f.ids;

  try {
    await f.first.runPromise(f.plan(0));

    const contenders = await Promise.all([
      f.first.runPromise(f.claim("a", now)),
      f.second.runPromise(f.claim("b", now)),
    ]);

    const winners = contenders.filter((lease) => lease !== undefined);
    expect(winners).toHaveLength(1);
    const original = winners[0]!;

    const batches = await Promise.all([
      f.first.runPromise(f.poll(original, now)),
      f.second.runPromise(f.poll(original, now)),
    ]);

    expect(batches.flat().map((row) => row.id)).toEqual(f.ids);

    const replacement = await f.second.runPromise(f.claim("replacement", expired));
    expect(replacement).toBeDefined();
    expect(replacement!.token).not.toBe(original.token);
    await expect(f.first.runPromise(f.settle(original, outgoing!, expired))).rejects.toThrow("Messenger lease lost");
    expect(await f.second.runPromise(f.poll(replacement!, expired))).toEqual([]);
    expect(await f.second.runPromise(f.poll(replacement!, expired))).toEqual([]);
    expect(await f.second.runPromise(f.state())).toEqual([{ status: "uncertain", notices: 1 }]);
  } finally {
    await f.dispose();
  }
});

test("a send interrupted by a restart leaves only that reply uncertain; queued replies go out afterwards", async () => {
  const f = await outbox(3);
  const [interrupted, ...queued] = f.ids;

  try {
    const original = (await f.first.runPromise(f.claim("before-restart", now)))!;
    // The process dies while the first reply is in flight: the rest were never claimed.
    expect((await f.first.runPromise(f.poll(original, now))).map((row) => row.id)).toEqual([interrupted!]);

    const replacement = (await f.second.runPromise(f.claim("after-restart", expired)))!;

    for (const id of queued) {
      expect((await f.second.runPromise(f.poll(replacement, expired))).map((row) => row.id)).toEqual([id]);
      await f.second.runPromise(f.settle(replacement, id, expired));
    }

    expect(await f.second.runPromise(f.poll(replacement, expired))).toEqual([]);
    expect(await f.second.runPromise(f.state())).toEqual([
      { status: "uncertain", notices: 1 },
      { status: "sent", notices: 1 },
      { status: "sent", notices: 1 },
    ]);
  } finally {
    await f.dispose();
  }
});

test("an access refusal consumes one planned delay across leases and leaves other replies alone", async () => {
  const f = await outbox(2);
  const [planned, ordinary] = f.ids;
  const refused = { sent: false, refused: true, refusalCode: "not_in_channel" };

  try {
    await f.first.runPromise(f.plan(0));
    const first = (await f.first.runPromise(f.claim("first", now)))!;
    expect((await f.first.runPromise(f.poll(first, now))).map((row) => row.id)).toEqual([planned!]);
    await f.first.runPromise(f.settle(first, planned!, now, refused));
    expect((await f.first.runPromise(f.poll(first, now))).map((row) => row.id)).toEqual([ordinary!]);
    await f.first.runPromise(f.settle(first, ordinary!, now, refused));
    expect(await f.first.runPromise(f.state())).toEqual([
      { status: "failed", notices: 2 },
      { status: "pending", notices: 2 },
    ]);

    const due = new Date(now.getTime() + 60_000);
    const early = new Date(due.getTime() - 1);
    const next = (await f.second.runPromise(f.claim("next", early)))!;
    expect(await f.second.runPromise(f.poll(next, early))).toEqual([]);
    expect((await f.second.runPromise(f.poll(next, due))).map((row) => row.id)).toEqual([planned!]);
    await f.second.runPromise(f.settle(next, planned!, due, refused));
    expect(await f.second.runPromise(f.state())).toEqual([
      { status: "failed", notices: 3 },
      { status: "failed", notices: 3 },
    ]);
  } finally {
    await f.dispose();
  }
});
