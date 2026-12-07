import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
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

test("the project PR list scopes repository origins, deduplicates reads and invalidates cursor access", async () => {
  const fixture = projectPrFixture();
  const mcp = projectPrMcp();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);
    const active = await prWorkspace(gw, "/repo/primary");
    const secondary = await prWorkspace(gw, "/repo/secondary", active.projectId);
    const archived = await prWorkspace(gw, "/repo/archived", "", "Archived project");
    await gw.api.archiveProject({ projectId: archived.projectId });

    const revokedWorker = crypto.randomUUID();
    const offlineWorker = crypto.randomUUID();
    const foreign = crypto.randomUUID();
    const foreignProject = crypto.randomUUID();
    await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO workers(id,owner_user_id,name,credential_hash,revoked_at)
        VALUES (${revokedWorker},${gw.userId},'Revoked worker','unused',${new Date()}),
          (${offlineWorker},${gw.userId},'Offline worker','unused',NULL)`;
        yield* sql`UPDATE project_workspaces SET worker_id=${offlineWorker} WHERE id=${secondary.workspaceId}`;
        yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,git_origin,root_path)
        VALUES (${crypto.randomUUID()},${active.projectId},${revokedWorker},'github.com/itsoltech/revoked','/repo/revoked')`;
        yield* sql`INSERT INTO users(id,email,display_name,role) VALUES (${foreign},'pr-list-foreign@example.test','Foreign','user')`;
        yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES (${foreignProject},${foreign},'Foreign project','foreign-project')`;
      }),
    );
    const connector = await connectProjectPrMcp(gw, mcp, active.projectId);
    const calls = mcp.calls.length;

    for (const projectId of [foreignProject, archived.projectId, crypto.randomUUID()]) {
      expect(await prErrorCode(gw.api.listProjectPullRequests({ projectId }))).toBe(Code.NotFound);
    }

    expect(fixture.listCalls()).toBe(0);
    expect(mcp.calls).toHaveLength(calls);
    const first = await gw.api.listProjectPullRequests({ limit: 2 });

    expect(first.items.map((row) => [row.number, row.accessKind])).toEqual([
      [4, "mcp"],
      [3, "native"],
    ]);
    expect(first.items[1]).toMatchObject({
      title: "Native title 3",
      checksState: "failure",
      reviewDecision: "approved",
    });
    expect(first.items.map((row) => row.workspaces.map((workspace) => workspace.workspaceId).sort())).toEqual(
      Array(2).fill([active.workspaceId, secondary.workspaceId].sort()),
    );
    expect(mcp.calls.slice(calls)).toEqual([
      {
        name: "search_pull_requests",
        args: expect.objectContaining({ query: "repo:itsoltech/canopy is:pr is:open draft:false" }),
      },
    ]);
    expect(first.sources.map((row) => row.status?.state)).toEqual(["ready", "ready"]);
    expect(fixture.listCalls()).toBe(1);
    expect(fixture.resolveCalls()).toBe(0);
    expect((await gw.api.listProjectPullRequests({ limit: 2, cursor: first.snapshot })).items).toEqual(first.items);
    const second = await gw.api.listProjectPullRequests({ limit: 2, cursor: first.nextCursor });
    expect(second.items.map((row) => row.number)).toEqual([2, 1]);
    expect((await gw.api.listProjectPullRequests({ limit: 2 })).items).toEqual(first.items);
    expect(fixture.listCalls()).toBe(1);

    await gw.api.setConnectorAccess({
      accountId: connector.id,
      expectedRevision: connector.revision,
      allProjects: false,
    });
    expect(await prErrorCode(gw.api.listProjectPullRequests({ limit: 2, cursor: first.nextCursor }))).toBe(
      Code.FailedPrecondition,
    );
    const beforeRevision = await gw.api.listProjectPullRequests({ limit: 1 });
    await gw.runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`UPDATE github_accounts SET revision=revision+1 WHERE id=${account}`,
      ),
    );
    expect(await prErrorCode(gw.api.listProjectPullRequests({ limit: 1, cursor: beforeRevision.snapshot }))).toBe(
      Code.FailedPrecondition,
    );

    fixture.partial();
    fixture.advance(31_000);
    const partial = await gw.api.listProjectPullRequests({});
    expect(partial.sources.map((source) => source.status?.state)).toEqual(["partial"]);
    expect(partial.items.map((row) => row.number)).toEqual([3, 2, 1]);
    fixture.advance(300_001);
    expect(await prErrorCode(gw.api.listProjectPullRequests({ cursor: partial.snapshot }))).toBe(
      Code.FailedPrecondition,
    );

    fixture.fallback();
    const rest = await gw.api.listProjectPullRequests({});
    expect(rest.items.map((row) => row.title)).toEqual([
      "REST pull request 3",
      "REST pull request 2",
      "REST pull request 1",
    ]);
    expect(rest.sources[0]?.status?.state).toBe("partial");
    fixture.advance(31_000);
    expect((await gw.api.listProjectPullRequests({})).items).toEqual(rest.items);
    expect(fixture.notModified).toBe(1);
    expect(fixture.restStates).toEqual(["open", "open"]);
  } finally {
    await gw.close();
    await fixture.close();
    await mcp.close();
  }
}, 60_000);

test("the open filter selects an older pull request before applying the upstream page limit", async () => {
  const fixture = projectPrFixture(
    Array.from({ length: 64 }, (_, index) => index + 1),
    (number) => {
      if (number === 1) return "OPEN";

      if (number === 2) return "MERGED";

      return "CLOSED";
    },
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const placement = await prWorkspace(gw, "/repo/older-open");
    const open = await gw.api.listProjectPullRequests({ projectId: placement.projectId });
    expect(open.items.map((row) => row.number)).toEqual([1]);
    expect(open.sources[0]?.status?.state).toBe("ready");
    expect(fixture.listCalls()).toBe(1);

    const closed = await gw.api.listProjectPullRequests({
      projectId: placement.projectId,
      state: "closed",
      limit: 100,
    });

    expect(closed.items.map((row) => row.number)).toEqual(Array.from({ length: 60 }, (_, index) => 64 - index));
    expect(closed.sources[0]?.status?.state).toBe("partial");

    const merged = await gw.api.listProjectPullRequests({ projectId: placement.projectId, state: "merged" });
    expect(merged.items.map((row) => row.number)).toEqual([2]);
    expect(merged.sources[0]?.status?.state).toBe("ready");
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a first PR page recovers once from native token refresh and preserves its source ID", async () => {
  const fixture = projectPrFixture();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);
    const placement = await prWorkspace(gw, "/repo/refresh-token");
    const first = await gw.api.listProjectPullRequests({ projectId: placement.projectId });
    const before = (await gw.api.listGitHubAccounts({})).accounts.find((row) => row.id === account)?.revision;
    fixture.advance(8 * 3_600_000);
    // Keep the catalogue fresh so the PR read itself rotates the expiring token.
    const now = new Date(fixture.options.now!());
    await gw.runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`UPDATE github_accounts SET catalog_verified_at=${now} WHERE id=${account}`,
      ),
    );

    const refreshed = await gw.api.listProjectPullRequests({ projectId: placement.projectId });
    const after = (await gw.api.listGitHubAccounts({})).accounts.find((row) => row.id === account)?.revision;
    expect(after).toBe(before! + 1n);
    expect(refreshed.items.map((row) => row.sourceId)).toEqual(first.items.map((row) => row.sourceId));
    expect(refreshed.items.map((row) => row.number)).toEqual([3, 2, 1]);
    expect(refreshed.sources[0]?.status?.state).toBe("ready");

    const [item] = first.items;

    const result = await gw.api.resolveProjectPullRequest({
      repositoryName: item!.repositoryName,
      repositoryKey: item!.repositoryKey,
      number: item!.number,
      sourceId: item!.sourceId,
    });

    expect(result.destination.case).toBe("pullRequestId");
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);
