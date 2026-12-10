import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import { Provider } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectGitHub } from "./support/github-pr.ts";
import {
  connectProjectPrMcp,
  projectPrFixture,
  projectPrMcp,
  prErrorCode,
  prWorkspace,
} from "./support/github-project-prs.ts";

test("resolves native PRs without threads and returns a canonical URL for connector-only PRs", async () => {
  const fixture = projectPrFixture();
  const mcp = projectPrMcp();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const other = await startScriptedSqliteTestGateway();

  try {
    await connectGitHub(gw, fixture);
    const placement = await prWorkspace(gw, "/repo/resolve");
    await connectProjectPrMcp(gw, mcp, placement.projectId);
    const list = () => gw.api.listProjectPullRequests({ projectId: placement.projectId });
    const rows = (await list()).items;
    const native = rows.find((row) => row.number === 3)!;
    const connector = rows.find((row) => row.number === 4)!;

    const pick = ({ repositoryName, repositoryKey, number, sourceId }: typeof native) => ({
      repositoryName,
      repositoryKey,
      number,
      sourceId,
    });

    await prWorkspace(other, "/repo/other");
    expect(await prErrorCode(other.api.resolveProjectPullRequest(pick(native)))).toBe(Code.NotFound);

    for (const row of [native, connector]) {
      const guessed = { ...pick(row), sourceId: crypto.randomUUID() };
      expect(await prErrorCode(gw.api.resolveProjectPullRequest(guessed))).toBe(Code.FailedPrecondition);
    }

    const [first, second] = await Promise.all([
      gw.api.resolveProjectPullRequest(pick(native)),
      gw.api.resolveProjectPullRequest(pick(native)),
    ]);

    expect(second).toEqual(first);
    expect(first.destination.case).toBe("pullRequestId");

    if (first.destination.case !== "pullRequestId") throw new Error("Missing pull request ID");
    const pullRequestId = first.destination.value;

    const stored = await gw.runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) =>
          sql<{ repository_name: string }>`SELECT repository_name FROM github_pull_requests WHERE id=${pullRequestId}`,
      ),
    );

    expect(stored[0]?.repository_name).toBe("Itsoltech/Canopy");
    expect(fixture.resolveCalls()).toBe(1);
    expect((await gw.api.getPullRequest({ pullRequestId })).summary?.ref).toMatchObject({
      id: pullRequestId,
      number: 3,
    });
    expect(await prErrorCode(other.api.getPullRequest({ pullRequestId }))).toBe(Code.NotFound);
    expect((await gw.api.resolveProjectPullRequest(pick(connector))).destination).toEqual({
      case: "externalUrl",
      value: "https://github.com/itsoltech/canopy/pull/4",
    });
    expect(await prErrorCode(gw.api.resolveProjectPullRequest({ ...pick(connector), number: 5 }))).toBe(Code.NotFound);

    const threads = await Promise.all(
      Array.from({ length: 13 }, (_, index) =>
        gw.api.createThread({ ...placement, provider: Provider.CODEX, title: `Linked thread ${index}` }),
      ),
    );

    const linked = threads.map((result) => result.thread!.id);
    const [unlinked, deleted] = linked.slice(-2);
    await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const rows = linked.map((id, index) => ({
          owner_user_id: gw.userId,
          thread_id: id,
          pull_request_id: pullRequestId,
          source: "manual",
          evidence: "{}",
          last_seen_at: new Date(Date.UTC(2026, 11, 6, 10, index)),
        }));

        for (const row of rows) yield* sql`INSERT INTO thread_pull_requests ${sql.insert(row)}`;
        yield* sql`UPDATE thread_pull_requests SET unlinked_at=${new Date()} WHERE thread_id=${unlinked!}`;
        yield* sql`UPDATE threads SET deleted_at=${new Date()} WHERE id=${deleted!}`;
      }),
    );

    expect((await list()).items.find((row) => row.number === 3)).toMatchObject({
      linkedThreadIds: linked.slice(1, 11).reverse(),
      linkedThreadCount: 11,
    });
    await gw.api.archiveProject({ projectId: placement.projectId });
    expect(await prErrorCode(gw.api.resolveProjectPullRequest(pick(native)))).toBe(Code.NotFound);
  } finally {
    await other.close();
    await gw.close();
    await fixture.close();
    await mcp.close();
  }
}, 60_000);
