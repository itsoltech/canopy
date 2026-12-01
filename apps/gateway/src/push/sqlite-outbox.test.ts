import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { claimPushDismissals, settlePushDismissal } from "./dismissal-store.ts";
import { claimPushJobs, settlePushJob } from "./store.ts";
import { pushRegistration, setMobilePushSubscription } from "./subscriptions.ts";

test("a bot reply reaches its owner's phone once across SQLite claimers and is dismissed after the reply is read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canopy-push-"));
  const file = join(dir, "gateway.sqlite");
  const first = ManagedRuntime.make(sqliteLayer(file));
  const second = ManagedRuntime.make(sqliteLayer(file));
  const owner = crypto.randomUUID();
  const phone = crypto.randomUUID();
  const otherOwner = crypto.randomUUID();
  const otherPhone = crypto.randomUUID();
  const bot = crypto.randomUUID();
  const turn = crypto.randomUUID();
  const message = crypto.randomUUID();

  try {
    await bootstrapSqlite({ sqlitePath: file });
    const sql = await first.runPromise(SqlClient.SqlClient);
    await first.runPromise(
      Effect.gen(function* () {
        for (const [user, device] of [
          [owner, phone],
          [otherOwner, otherPhone],
        ] as const) {
          yield* sql`INSERT INTO users (id, email, display_name, role)
          VALUES (${user}, ${user + "@example.test"}, 'Owner', 'user')`;
          yield* sql`INSERT INTO mobile_devices (id, owner_user_id, name, platform, token_hash, pairing_version)
          VALUES (${device}, ${user}, 'Phone', 'ios', ${device.replaceAll("-", "").repeat(2)}, 2)`;
          yield* setMobilePushSubscription(user, device, pushRegistration(Buffer.alloc(32, 1), device, "preview"));
        }

        yield* sql`INSERT INTO bots (id, owner_user_id, client_request_id, configuration, provider, provider_instance)
        VALUES (${bot}, ${owner}, 'bot', '{}', 'codex', 'native')`;
        yield* sql`INSERT INTO bot_turns (id, bot_id, client_request_id, input) VALUES (${turn}, ${bot}, 'turn', 'question')`;
        yield* sql`INSERT INTO bot_messages (id, bot_id, turn_id, message_key, sender_id, recipient_id, text)
        VALUES (${message}, ${bot}, ${turn}, 'answer', ${bot}, 'user', 'answer')`;
      }),
    );
    expect(await first.runPromise(sql`SELECT device_id, owner_user_id FROM mobile_push_outbox`)).toEqual([
      { device_id: phone, owner_user_id: owner },
    ]);

    expect(await second.runPromise(claimPushJobs(otherOwner, undefined))).toEqual([]);

    const concurrent = await Promise.all([
      first.runPromise(claimPushJobs(owner, undefined)),
      second.runPromise(claimPushJobs(owner, undefined)),
    ]);

    const jobs = concurrent.flat();
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    expect(job).toMatchObject({
      device_id: phone,
      destination_id: bot,
      event_kind: "message",
      event_id: message,
      attempts: 1,
    });
    await first.runPromise(settlePushJob(owner, job, { outcome: "accepted", ticketId: "ticket" }));
    expect(await first.runPromise(claimPushDismissals(owner, undefined))).toEqual([]);
    await first.runPromise(
      sql`UPDATE bots SET last_read_seq = (SELECT seq FROM bot_messages WHERE id = ${message}) WHERE id = ${bot}`,
    );

    const dismissals = await second.runPromise(claimPushDismissals(owner, undefined));
    expect(dismissals).toHaveLength(1);
    expect(dismissals[0]).toMatchObject({ device_id: phone, ids: [job.id] });
    await second.runPromise(settlePushDismissal(owner, dismissals[0]!, "sent"));

    const rows = await first.runPromise(
      sql<{
        marked: number;
        closed: number;
      }>`SELECT dismiss_at IS NOT NULL AS marked, dismissed_at IS NOT NULL AS closed
        FROM mobile_push_outbox WHERE id = ${job.id}`,
    );

    expect(rows).toEqual([{ marked: 0, closed: 1 }]);
  } finally {
    await first.dispose();
    await second.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
