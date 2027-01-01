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

    const revalidate = (lease: string, generation: bigint) =>
      first.runPromise(
        store.cacheRevalidate(account, cacheKey, lease, generation, { etag: "etag", now: at, ttl: 60_000 }),
      );

    expect(await revalidate(loser, 1n)).toEqual([]);
    expect(await revalidate(winner, 0n)).toEqual([]);
    expect(await revalidate(winner, 1n)).toHaveLength(1);
    expect((await first.runPromise(store.cacheRead(account, cacheKey)))[0]).toMatchObject({
      generation: 2n,
      etag: "etag",
      serialized_payload: JSON.stringify(payload),
    });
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
    expect(await revalidate(winner, 2n)).toEqual([]);
    expect(await first.runPromise(store.cacheRead(account, cacheKey))).toEqual([]);
  } finally {
    await first.dispose();
    await second.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("denying one repository revokes its live refresh and preserves other repositories and accounts across restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canopy-github-denial-"));
  const file = join(dir, "gateway.sqlite");
  const owner = crypto.randomUUID();
  const accountIds = [crypto.randomUUID(), crypto.randomUUID()];
  const key = Buffer.alloc(32, 1);
  const at = Date.now();
  const first = ManagedRuntime.make(sqliteLayer(file));

  try {
    await bootstrapSqlite({ sqlitePath: file });
    const sql = await first.runPromise(SqlClient.SqlClient);
    const store = githubStore(sql, key);
    await first.runPromise(
      sql`INSERT INTO users(id,email,display_name,role) VALUES(${owner},'scoped@example.test','Owner','user')`,
    );

    for (const [i, id] of accountIds.entries()) {
      await first.runPromise(sql`INSERT INTO github_accounts(id,owner_user_id,github_user_id,login,auth_kind,status)
        VALUES(${id},${owner},${String(i + 1)},'test','device','connected')`);
    }

    const accounts = await Promise.all(accountIds.map((id) => first.runPromise(store.owned(owner, id))));
    const [account, other] = accounts;

    if (!account || !other) throw new Error("Missing GitHub accounts");

    const fixtures = [
      { row: account, repo: "12", name: "org/a_b", cacheKey: "repo:12:issues:abc", number: 1 },
      { row: account, repo: "120", name: "org/axb", cacheKey: "summary:120:12", number: 1 },
      { row: other, repo: "12", name: "org/a_b", cacheKey: "repo:12:issues:abc", number: 2 },
    ];

    for (const f of fixtures) {
      const lease = crypto.randomUUID();
      await first.runPromise(store.cacheClaim(f.row, f.cacheKey, lease));
      await first.runPromise(store.cacheFinish(f.row, f.cacheKey, lease, { name: f.name }, "", at, 60_000));
      await first.runPromise(sql`INSERT INTO github_pull_requests(id,owner_user_id,repository_id,repository_name,number,node_id,created_at,summary,summary_account_id)
        VALUES(${crypto.randomUUID()},${owner},${f.repo},${f.name},${f.number},${String(f.number)},${new Date(at)},'{}',${f.row.id})`);
    }

    const thread = crypto.randomUUID();
    const project = crypto.randomUUID();
    const privateSummary = JSON.stringify({ title: "Private review" });
    await first.runPromise(
      Effect.gen(function* () {
        yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES(${project},${owner},'Project','project')`;
        yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider)
        VALUES(${thread},${thread},${project},${owner},'main','gateway','openai')`;
        yield* sql`INSERT INTO github_repository_accounts(owner_user_id,repository_id,repository_name,account_id)
        VALUES(${owner},'12','org/a_b',${account.id})`;
        yield* sql`UPDATE github_pull_requests SET summary=${privateSummary}
        WHERE owner_user_id=${owner} AND repository_id='12' AND number=1`;
        yield* sql`INSERT INTO thread_pull_requests(owner_user_id,thread_id,pull_request_id,source,evidence)
        SELECT ${owner},${thread},id,'manual','manual' FROM github_pull_requests
        WHERE owner_user_id=${owner} AND repository_id='12' AND number=1`;
        yield* store.prProject(owner, thread);
      }),
    );

    const [before] = await first.runPromise(
      sql<{
        newest_pull_request: string;
        pull_request_revision: number;
      }>`SELECT newest_pull_request,pull_request_revision FROM threads WHERE id=${thread}`,
    );

    expect(before?.newest_pull_request).toContain("Private review");
    const legacyImage = `image:${"f".repeat(64)}:attachment`;
    const otherImage = "repo:120:image:binding:attachment";

    for (const cacheKey of [legacyImage, otherImage]) {
      const lease = crypto.randomUUID();
      await first.runPromise(store.cacheClaim(account, cacheKey, lease));
      await first.runPromise(store.cacheFinish(account, cacheKey, lease, { private: true }, "", at, 60_000));
    }

    const refresh = crypto.randomUUID();
    await first.runPromise(store.cacheClaim(account, "repository:org/a_b:identity", refresh));
    const invalidated = await first.runPromise(store.cacheInvalidateRepository(owner, account.id, "12", "org/a_b"));
    expect(invalidated.changed).toEqual([thread]);
    await first.dispose();

    const reopened = ManagedRuntime.make(sqliteLayer(file));

    try {
      const db = await reopened.runPromise(SqlClient.SqlClient);
      const restarted = githubStore(db, key);
      expect(
        await reopened.runPromise(db`SELECT newest_pull_request,pull_request_revision FROM threads WHERE id=${thread}`),
      ).toEqual([{ newest_pull_request: null, pull_request_revision: before!.pull_request_revision + 1 }]);
      expect(
        await reopened.runPromise(
          restarted.cacheFinish(account, "repository:org/a_b:identity", refresh, { private: true }, "", at, 60_000),
        ),
      ).toEqual([]);
      expect(await reopened.runPromise(restarted.cacheRead(account, legacyImage))).toEqual([]);
      expect(await reopened.runPromise(restarted.cacheRead(account, otherImage))).toHaveLength(1);
      expect(await reopened.runPromise(restarted.cacheRead(account, "repo:12:issues:abc"))).toEqual([]);
      expect(await reopened.runPromise(restarted.cacheRead(account, "summary:120:12"))).toHaveLength(1);
      expect(await reopened.runPromise(restarted.cacheRead(other, "repo:12:issues:abc"))).toHaveLength(1);

      const summaries = await reopened.runPromise(
        db`SELECT repository_id,summary_account_id FROM github_pull_requests WHERE summary IS NOT NULL ORDER BY number`,
      );

      expect(summaries).toEqual([
        { repository_id: "120", summary_account_id: account.id },
        { repository_id: "12", summary_account_id: other.id },
      ]);
    } finally {
      await reopened.dispose();
    }
  } finally {
    await first.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
