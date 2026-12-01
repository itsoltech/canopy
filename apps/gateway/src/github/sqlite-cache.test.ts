import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { githubStore } from "./store.ts";

test("a SQLite GitHub cache fill rejects a losing lease and a revoked access revision", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canopy-github-cache-"));
  const file = join(dir, "gateway.sqlite");
  const first = ManagedRuntime.make(sqliteLayer(file));
  const second = ManagedRuntime.make(sqliteLayer(file));
  const owner = crypto.randomUUID();
  const id = crypto.randomUUID();
  const revision = 9_007_199_254_740_993n;
  const key = Buffer.alloc(32, 1);
  const cacheKey = "summary:123:42";
  const leases = [crypto.randomUUID(), crypto.randomUUID()] as const;
  const at = Date.now();

  try {
    await bootstrapSqlite({ sqlitePath: file });
    const sql = await first.runPromise(SqlClient.SqlClient);
    const store = githubStore(sql, key);

    const account = await first.runPromise(
      Effect.gen(function* () {
        yield* sql`INSERT INTO users (id,email,display_name,role) VALUES (${owner},'cache@example.test','Owner','user')`;
        yield* sql`INSERT INTO github_accounts (id,owner_user_id,github_user_id,login,auth_kind,status,revision)
        VALUES (${id},${owner},'42','test','device','connected',${revision})`;

        return yield* store.owned(owner, id);
      }),
    );

    expect(account.revision).toBe(revision);

    const other = githubStore(await second.runPromise(SqlClient.SqlClient), key);

    const [left, right] = await Promise.all([
      first.runPromise(store.cacheClaim(account, cacheKey, leases[0])),
      second.runPromise(other.cacheClaim(account, cacheKey, leases[1])),
    ]);

    expect(left.length + right.length).toBe(1);

    const winner = left.length ? leases[0] : leases[1];
    const loser = left.length ? leases[1] : leases[0];
    const payload = { title: "Private pull request" };
    expect(await first.runPromise(store.cacheFinish(account, cacheKey, loser, payload, "", at, 60000))).toEqual([]);
    expect(await second.runPromise(other.cacheFinish(account, cacheKey, winner, payload, "", at, 60000))).toHaveLength(
      1,
    );
    const [cached] = await first.runPromise(store.cacheRead(account, cacheKey));
    expect(cached?.serialized_payload && JSON.parse(cached.serialized_payload)).toEqual(payload);
    expect(cached?.generation).toBe(1n);

    await first.runPromise(store.cacheClaim(account, cacheKey, winner));
    const refreshLease = crypto.randomUUID();
    await second.runPromise(other.refreshClaim(account, refreshLease, at));

    const tokens = {
      accessToken: "fixture",
      refreshToken: "fixture",
      expiresAt: at + 60000,
      refreshExpiresAt: at + 120000,
      clientId: "client",
    };

    const [rotated] = await second.runPromise(other.refreshFinish(account, refreshLease, tokens, at));
    expect(rotated?.revision).toBe(revision + 1n);
    expect(
      await first.runPromise(
        sql`SELECT 1 FROM github_pr_cache WHERE account_id=${id} AND cache_key=${cacheKey} AND lease_id=${winner}`,
      ),
    ).toHaveLength(1);

    expect(await first.runPromise(store.cacheFinish(account, cacheKey, winner, payload, "", at, 60000))).toEqual([]);
    expect(await first.runPromise(store.cacheRead(account, cacheKey))).toEqual([]);
  } finally {
    await first.dispose();
    await second.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
