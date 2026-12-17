import { expect, test } from "bun:test";
import { migrations } from "@canopy/db";
import { dockerAvailable } from "@canopy/db/testing";
import { Effect } from "effect";
import { Migrator, SqlClient } from "effect/sql";
import { githubPullRequests } from "../../apps/gateway/src/github/store-pull-requests.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, startTestGateway, type TestGateway } from "./support/gateway.ts";
import { connectGitHub, githubPrFixture, githubThread } from "./support/github-pr.ts";

/** Commit the real unlink only once the competing projection has queued behind its thread lock. */
async function raceUnlink(gw: TestGateway, thread: string, pr: string, revision: bigint, project: () => Promise<void>) {
  const locked = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();

  const unlink = gw.runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* githubPullRequests(sql).prUnlink(gw.userId, thread, pr, revision);
          locked.resolve((yield* sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`)[0]!.pid);
          yield* Effect.promise(() => release.promise);
        }),
      ),
    ),
  );

  let projecting: Promise<void> | undefined;
  let observing: Promise<boolean> | undefined;

  try {
    const pid = await Promise.race([
      locked.promise,
      unlink.then(() => {
        throw new Error("Unlink completed before taking the thread lock");
      }),
    ]);

    projecting = project();
    observing = eventually(
      () =>
        gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) => sql`SELECT pid FROM pg_stat_activity WHERE datname=current_database()
                AND wait_event_type='Lock' AND ${pid}::integer=ANY(pg_blocking_pids(pid))
                AND query ILIKE '%threads%'`,
          ),
        ),
      (rows) => rows.length > 0,
    ).then((rows) => rows.length > 0);

    const blocked = await Promise.race([
      observing,
      projecting.then(() => {
        throw new Error("Projection completed before unlink committed");
      }),
    ]);

    expect(blocked).toBe(true);
  } finally {
    release.resolve();
    await Promise.allSettled([unlink, projecting, observing]);
  }

  await unlink;
  await projecting;
}

test.skipIf(!dockerAvailable).each(["pull request", "repository"])(
  "a concurrent %s refresh preserves the committed unlink in the thread projection",
  async (scope) => {
    const fixture = githubPrFixture();
    const gw = await startTestGateway({ github: fixture.options });
    const name = "itsoltech/canopy";

    try {
      const account = await connectGitHub(gw, fixture);
      await gw.api.setGitHubRepositoryAccount({ repositoryName: name, accountId: account });
      const threadId = await githubThread(gw);
      const linked = await gw.api.linkThreadPullRequest({ threadId, url: `https://github.com/${name}/pull/42` });
      const ref = linked.links[0]!.summary!.ref!;
      fixture.echoText(" · concurrent edit");

      if (scope === "repository") {
        // A background summary read can finish before the repository's thread projections are refreshed.
        await gw.core.github.accounts.prs.load(name, ref.number, true);
      }

      await raceUnlink(gw, threadId, ref.id, linked.revision, async () => {
        if (scope === "repository") await gw.core.github.accounts.prs.changed({ repository: ref.repositoryId });
        else await gw.api.getPullRequest({ pullRequestId: ref.id, refresh: true });
      });

      const current = (await gw.api.getThread({ threadId })).thread!;
      expect((await gw.api.listThreadPullRequests({ threadId })).links).toBeEmpty();
      expect(current.pullRequestCount).toBe(0);
      expect(current.newestPullRequest).toBeUndefined();
      expect(current.pullRequestRevision).toBe(linked.revision + 1n);
    } finally {
      await gw.close();
      await fixture.close();
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "upgrading linked PRs preserves the list fence and reconciles a missing fingerprint once",
  async () => {
    const fixture = githubPrFixture();
    const gw = await startTestGateway({ github: fixture.options });

    try {
      const account = await connectGitHub(gw, fixture);
      const name = "itsoltech/canopy";
      await gw.api.setGitHubRepositoryAccount({ repositoryName: name, accountId: account });
      const threadId = await githubThread(gw);
      const first = await gw.api.linkThreadPullRequest({ threadId, url: `https://github.com/${name}/pull/61` });
      const id = first.links[0]!.summary!.ref!.id;

      const linked = await gw.api.linkThreadPullRequest({
        threadId,
        url: `https://github.com/${name}/pull/62`,
        expectedRevision: first.revision,
      });

      // Downgrade and upgrade the test fixture in one transaction. Readers can only observe a complete schema.
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use((sql) =>
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`DROP VIEW github_pr_projection_summaries`;
              yield* sql`ALTER TABLE thread_pull_requests DROP COLUMN projected_summary_hash`;

              const applied = yield* Migrator.make({})({
                loader: migrations.pipe(Effect.map((all) => all.filter(([, name]) => name === "github_pr_projection"))),
                table: "projection_upgrade_test",
              });

              expect(applied).toHaveLength(1);

              const stored = yield* sql<{
                size: number;
              }>`SELECT octet_length(projected_summary_hash) AS size FROM thread_pull_requests
        WHERE owner_user_id=${gw.userId}::uuid AND thread_id=${threadId}::uuid`;

              expect(stored).toEqual([{ size: 32 }, { size: 32 }]);
            }),
          ),
        ),
      );
      const revision = async () => (await gw.core.github.accounts.prs.list(threadId)).revision;
      expect(await revision()).toBe(linked.revision);
      await gw.api.getPullRequest({ pullRequestId: id });
      expect(await revision()).toBe(linked.revision);

      // An older gateway may add a link without recording a fingerprint during a rolling upgrade.
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE thread_pull_requests SET projected_summary_hash=NULL
      WHERE owner_user_id=${gw.userId}::uuid AND thread_id=${threadId}::uuid AND pull_request_id=${id}::uuid`,
        ),
      );
      await gw.api.getPullRequest({ pullRequestId: id });
      expect(await revision()).toBe(linked.revision + 1n);
      await gw.api.getPullRequest({ pullRequestId: id });
      expect(await revision()).toBe(linked.revision + 1n);
    } finally {
      await gw.close();
      await fixture.close();
    }
  },
  60_000,
);

test("GitHub refresh publishes changed archives but skips deleted links and unrelated accounts", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const owner = gw.userId;
  const account = crypto.randomUUID();
  const project = crypto.randomUUID();
  const archived = crypto.randomUUID();
  const deleted = crypto.randomUUID();
  const unrelated = crypto.randomUUID();
  const updates: string[] = [];

  const stop = [archived, deleted, unrelated].map((id) =>
    gw.core.hub.observeThread(id, ({ change }) => {
      if (change.case === "thread") updates.push(change.value.id);
    }),
  );

  try {
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES(${project},${owner},'Project','project')`;
          yield* sql`INSERT INTO github_accounts(id,owner_user_id,github_user_id,login,auth_kind,status)
        VALUES(${account},${owner},'1','test','device','connected')`;
          yield* sql`INSERT INTO github_repository_accounts(owner_user_id,repository_id,repository_name,account_id)
        VALUES(${owner},'1','org/one',${account})`;

          for (const [i, id] of [archived, deleted, unrelated].entries()) {
            const pr = crypto.randomUUID();
            const at = new Date();
            yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,title,archived_at,deleted_at,pull_request_count)
          VALUES(${id},${id},${project},${owner},'main','gateway','openai','archived','Archive',${at},${id === deleted ? at : null},1)`;
            yield* sql`INSERT INTO github_pull_requests(id,owner_user_id,repository_id,repository_name,number,node_id,created_at)
          VALUES(${pr},${owner},${id === unrelated ? "2" : "1"},${id === unrelated ? "org/two" : "org/one"},${i + 1},${pr},${at})`;
            yield* sql`INSERT INTO thread_pull_requests(owner_user_id,thread_id,pull_request_id,source,evidence)
          VALUES(${owner},${id},${pr},'manual','')`;
          }
        }),
      ),
    );

    const prs = gw.core.github.accounts.prs;
    await prs.changed({ account });
    expect(updates.splice(0)).toEqual([archived]);
    await prs.changed({ repository: "1" });
    expect(updates).toBeEmpty();

    // The access transaction advances the revision even though the summary was already absent.
    const before = (await gw.api.getThread({ threadId: archived })).thread!.pullRequestRevision;
    await gw.api.disconnectGitHubAccount({ accountId: account });
    expect(updates).toEqual([archived]);
    expect((await gw.api.getThread({ threadId: archived })).thread!.pullRequestRevision).toBeGreaterThan(before);

    const untouched = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT id FROM threads WHERE pull_request_revision=0 AND id IN (${deleted},${unrelated})`,
      ),
    );

    expect(untouched).toHaveLength(2);
  } finally {
    for (const unsubscribe of stop) unsubscribe();
    await gw.close();
  }
});
