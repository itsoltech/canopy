import { expect, spyOn, test } from "bun:test";
import { issueMcp } from "./support/owner-issues.ts";
import { linkedRead, readFixture } from "./support/github-read.ts";
import { create } from "@bufbuild/protobuf";
import { github, ui } from "@canopy/contracts";
import { ProjectPullRequestList } from "../../apps/gateway/src/github/project-pr-list.ts";
import { Code, createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { SERVICE_TOKEN } from "./support/gateway-rpc.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectGitHub, githubThread } from "./support/github-pr.ts";
import { eventually } from "./support/scripted-worker.ts";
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
    const warm = await gw.api.listProjectPullRequests({ limit: 2 });
    expect(warm.items).toEqual(first.items);
    expect(warm.snapshot).toBe(first.snapshot);
    expect(mcp.calls).toHaveLength(calls + 1);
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
    expect(
      await eventually(
        async () => fixture.notModified,
        (count) => count === 1,
      ),
    ).toBe(1);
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

    const refreshed = await eventually(
      () => gw.api.listProjectPullRequests({ projectId: placement.projectId }),
      (page) => page.sources[0]?.status?.state === "ready" && !page.sources[0].status.refreshing,
    );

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

test("four repositories share a GraphQL call and local filters reuse the native OPEN collection", async () => {
  const otherRepository = "itsoltech/alpha";
  const names = ["itsoltech/canopy", otherRepository, "itsoltech/bravo", "itsoltech/charlie"];

  const fixture = projectPrFixture([1, 2, 3, 4, 5, 6], () => "OPEN", {
    repositories: names,
    draft: (number) => number === 6,
    metadataErrors: (number) => (number === 5 ? [["reviewDecision"]] : []),
    metadata: (number) => {
      if (number === 1) return { viewerDidAuthor: true };

      if (number === 2)
        return {
          assignees: { nodes: [{ login: "Account-101" }], pageInfo: { hasNextPage: true } },
          reviewDecision: "CHANGES_REQUESTED",
        };

      if (number === 3)
        return {
          reviewRequests: {
            nodes: [
              { requestedReviewer: { __typename: "User", login: "account-101" } },
              { requestedReviewer: { __typename: "Team", slug: "platform", organization: { login: "itsoltech" } } },
            ],
            pageInfo: { hasNextPage: true },
          },
          commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
        };

      if (number === 4)
        return {
          assignees: { nodes: [{ login: "someone-else" }], pageInfo: { hasNextPage: true } },
          reviewDecision: null,
          commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
        };

      if (number === 5) return { reviewDecision: null, commits: { nodes: [] } };

      return {};
    },
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/canopy");

    for (const [index, repository] of names.slice(1).entries())
      await prWorkspace(gw, `/repo/alias-${index}`, projectId, "PR project", repository);

    const list = (request: Parameters<typeof gw.api.listProjectPullRequests>[0] = {}) =>
      gw.api.listProjectPullRequests({ projectId, ...request });

    const first = await list({ limit: 1 });
    expect(first.listContractVersion).toBe(2);
    expect(first.availableRepositories).toEqual(names.toSorted());
    expect(first.sources.map((row) => row.viewerLogin)).toEqual(Array(4).fill("account-101"));
    expect(fixture.browseRequests).toEqual([names.toSorted().map((name) => ({ name, after: "", states: ["OPEN"] }))]);

    const repository = "itsoltech/canopy";
    const results = await list({ repository: "ITSOLTECH/CANOPY" });
    expect(results.items.map((row) => row.number)).toEqual([5, 4, 3, 2, 1]);
    expect(results.availableRepositories).toEqual(first.availableRepositories);
    expect(results.items.find((row) => row.number === 2)).toMatchObject({
      assignees: ["Account-101"],
      viewerRelations: ["assigned"],
      unknownFields: ["assignees"],
    });
    expect(results.items.find((row) => row.number === 3)).toMatchObject({
      viewerRelations: ["review_requested"],
      requestedReviewers: [
        { kind: "user", key: "account-101", label: "account-101" },
        { kind: "team", key: "itsoltech/platform", label: "itsoltech/platform" },
      ],
    });

    const expectNumbers = async (fields: Parameters<typeof list>[0], numbers: number[]) =>
      expect((await list({ repository, ...fields })).items.map((row) => row.number)).toEqual(numbers);

    const github = createClient(ui.GitHubService, createGrpcTransport({ baseUrl: gw.grpcUrl }));

    const draft = await github.listProjectPullRequests(
      { projectId, repository, state: "draft" },
      {
        headers: { authorization: `Bearer ${SERVICE_TOKEN}` },
      },
    );

    expect(draft.items.map((row) => row.number)).toEqual([6]);
    await expectNumbers({ involvement: "authored" }, [1]);
    await expectNumbers({ involvement: "assigned" }, [2]);
    await expectNumbers({ involvement: "review_requested" }, [3]);
    await expectNumbers({ involvement: "any_mine" }, [3, 2, 1]);
    await expectNumbers({ reviewStatus: "approved", checksStatus: "success" }, [3]);
    await expectNumbers({ reviewStatus: "changes_requested", checksStatus: "failure" }, [2]);
    await expectNumbers({ reviewStatus: "none", checksStatus: "none" }, [4]);
    await expectNumbers({ reviewStatus: "unknown", checksStatus: "unknown" }, [5]);
    await expectNumbers({ query: "  native Title 2  " }, [2]);
    expect(fixture.listCalls()).toBe(1);

    const selected = first.sources.find((source) => source.repositoryName === repository)?.status?.sourceId;
    expect(selected).toBeTruthy();
    await list({ refresh: true, refreshSourceIds: [selected ?? ""] });
    expect(fixture.browseRequests.at(-1)).toEqual([{ name: repository, after: "", states: ["OPEN"] }]);
    expect(fixture.listCalls()).toBe(2);
    expect(await prErrorCode(list({ limit: 1, cursor: first.nextCursor, refresh: true }))).toBe(Code.InvalidArgument);
    expect(await prErrorCode(list({ involvement: "watching" }))).toBe(Code.InvalidArgument);
    expect(await prErrorCode(list({ reviewStatus: "rejected" }))).toBe(Code.InvalidArgument);
    expect(await prErrorCode(list({ checksStatus: "green" }))).toBe(Code.InvalidArgument);

    const beforeDenial = await list({ limit: 1 });
    fixture.deny(repository);
    const denied = await list({ refreshSourceIds: [selected ?? ""] });
    expect(denied.items.every((row) => row.repositoryName !== repository)).toBe(true);
    expect(denied.sources.find((source) => source.repositoryName === repository)?.status?.diagnostics[0]?.reason).toBe(
      "repository_not_found_or_inaccessible",
    );
    expect(await prErrorCode(list({ limit: 1, cursor: beforeDenial.nextCursor }))).toBe(Code.FailedPrecondition);
    expect((await list({ repository: otherRepository })).items).toHaveLength(5);
    expect(fixture.listCalls()).toBe(3);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("the selected repository can be beyond the source cap without shrinking the repository inventory", async () => {
  const names = Array.from({ length: 25 }, (_, i) => `itsoltech/repo-${String(i).padStart(2, "0")}`);
  const fixture = projectPrFixture([1], () => "OPEN", { repositories: names });
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/cap", "", "Many repositories", names[0]);

    for (const [index, repository] of names.slice(1).entries())
      await prWorkspace(gw, `/repo/cap-${index}`, projectId, "Many repositories", repository);

    const repository = "itsoltech/repo-24";
    const result = await gw.api.listProjectPullRequests({ projectId, repository });
    expect(result.items.map((row) => row.repositoryName)).toEqual([repository]);
    expect(result.availableRepositories).toEqual(names);
    expect(fixture.browseRequests).toEqual([[{ name: repository, after: "", states: ["OPEN"] }]]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a continuation deadline retains page one after the first page of every native batch", async () => {
  const repositories = ["itsoltech/a", "itsoltech/b", "itsoltech/c", "itsoltech/d", "itsoltech/e"];

  const fixture = projectPrFixture(
    Array.from({ length: 34 }, (_, index) => index + 1),
    () => "OPEN",
    { repositories },
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/deadline", "", "Deadline repositories", repositories[0]);

    for (const [index, repository] of repositories.slice(1).entries())
      await prWorkspace(gw, `/repo/deadline-${index}`, projectId, "Deadline repositories", repository);

    fixture.browseWith((reads) => {
      if (!reads.some(({ after }) => !!after)) return;
      fixture.advance(8_001);

      return Response.json({}, { status: 503 });
    });
    const result = await gw.api.listProjectPullRequests({ projectId, limit: 100 });
    expect(
      fixture.browseRequests
        .slice(0, 2)
        .flat()
        .map(({ name, after }) => [name, after])
        .sort(),
    ).toEqual(repositories.map((name) => [name, ""]));
    expect(fixture.browseRequests[2]?.every(({ after }) => after === "30")).toBe(true);
    expect(result.items).toHaveLength(100);
    expect(result.items.slice(0, 5).map((row) => row.number)).toEqual([34, 34, 34, 34, 34]);
    expect(result.sources.map((source) => source.status?.diagnostics[0]?.reason)).toEqual(
      Array(5).fill("deadline_exceeded"),
    );
    expect(result.sources.every((source) => source.status?.verifiedAt && source.status.state === "partial")).toBe(true);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("setup diagnostics distinguish missing installations, unselected repositories, SSO and rate limits", async () => {
  const fixture = projectPrFixture();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/sso");
    await prWorkspace(gw, "/repo/uninstalled", projectId, "Installations", "absent-org/no-app");
    await prWorkspace(gw, "/repo/not-selected", projectId, "Installations", "organization-101/not-selected");
    fixture.browseWith(() =>
      Response.json(
        {},
        {
          status: 403,
          headers: { "x-github-sso": "required; url=https://untrusted.example/sso" },
        },
      ),
    );
    const result = await gw.api.listProjectPullRequests({ projectId });

    const cause = (name: string) =>
      result.sources.find((source) => source.repositoryName === name)?.status?.diagnostics[0];

    expect(cause("absent-org/no-app")).toMatchObject({
      reason: "repository_not_installed",
      actionUrl: "https://github.com/apps/canopy-fixture/installations/new",
    });
    expect(cause("organization-101/not-selected")).toMatchObject({
      reason: "repository_not_selected",
      actionUrl: "https://github.com/organizations/organization-101/settings/installations/101",
    });
    expect(cause("itsoltech/canopy")).toMatchObject({ reason: "sso_required", action: "authorize_sso", actionUrl: "" });
    expect(result.items).toEqual([]);

    fixture.browseWith(() => Response.json({}, { status: 429, headers: { "retry-after": "20" } }));
    const retry = await gw.api.listProjectPullRequests({ projectId, repository: "itsoltech/canopy", refresh: true });
    expect(retry.sources[0]?.status?.diagnostics[0]).toMatchObject({ reason: "rate_limited", action: "retry" });
    expect(retry.sources[0]?.status?.retryAt).toBeDefined();
    expect(retry.items).toEqual([]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a suspended installation is distinct from an absent installation", async () => {
  const fixture = projectPrFixture();
  fixture.suspendInstallation();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/suspended");
    const result = await gw.api.listProjectPullRequests({ projectId });
    expect(result.sources[0]?.status?.diagnostics[0]).toMatchObject({
      reason: "installation_suspended",
      actionUrl: "https://github.com/organizations/itsoltech/settings/installations/444",
    });
    expect(fixture.listCalls()).toBe(0);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("linked only fetches older PRs by number and invalidates a cursor when an active thread link is removed", async () => {
  const fixture = projectPrFixture(Array.from({ length: 65 }, (_, index) => index + 1));
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/linked");
    const thread = await githubThread(gw);

    const link = async (number: number) =>
      gw.api.linkThreadPullRequest({
        threadId: thread,
        url: `https://github.com/itsoltech/canopy/pull/${number}`,
        expectedRevision: (await gw.api.listThreadPullRequests({ threadId: thread })).revision,
      });

    await link(1);
    await link(65);
    const browsed = await gw.api.listProjectPullRequests({ projectId, limit: 100 });
    expect(browsed.items.some((row) => row.number === 1)).toBe(false);

    const list = (cursor = "") => gw.api.listProjectPullRequests({ projectId, linkedOnly: true, limit: 1, cursor });
    const first = await list();
    expect(first.items.map((row) => [row.number, row.linkedThreadCount])).toEqual([[65, 1]]);
    expect(fixture.linkedRequests).toEqual([[1]]);
    const second = await list(first.nextCursor);
    expect(second.items.map((row) => [row.number, row.linkedThreadIds])).toEqual([[1, [thread]]]);

    const association = await gw.api.listThreadPullRequests({ threadId: thread });
    const old = association.links.find((row) => row.summary?.ref?.number === 1)?.summary?.ref?.id;
    expect(old).toBeTruthy();
    await gw.api.unlinkThreadPullRequest({
      threadId: thread,
      pullRequestId: old ?? "",
      expectedRevision: association.revision,
    });
    expect(await prErrorCode(list(first.nextCursor))).toBe(Code.FailedPrecondition);
    expect((await list()).items.map((row) => row.number)).toEqual([65]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("stale collections keep their timestamps and coalesce a refresh while callers search locally", async () => {
  const fixture = projectPrFixture();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const gate = Promise.withResolvers<void>();

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/stale");
    const list = (query = "") => gw.api.listProjectPullRequests({ projectId, query });
    const before = await list();
    const status = before.sources[0]?.status;
    expect(status?.cachedAt).toBeDefined();

    fixture.advance(31_000);
    fixture.browseWith(async () => {
      await gate.promise;
    });

    const [one, two] = await Promise.all([list("title 1"), list("title 2")]);
    expect(one.items.map((row) => row.number)).toEqual([1]);
    expect(two.items.map((row) => row.number)).toEqual([2]);
    expect(one.sources[0]?.status).toMatchObject({
      stale: true,
      refreshing: true,
      cachedAt: status?.cachedAt,
      verifiedAt: status?.verifiedAt,
    });
    expect(two.sources[0]?.status?.refreshing).toBe(true);
    gate.resolve();

    const refreshed = await eventually(
      () => list(),
      (result) => !result.sources[0]?.status?.stale,
    );

    expect(refreshed.sources[0]?.status?.refreshing).toBe(false);
    expect(refreshed.sources[0]?.status?.cachedAt).not.toEqual(status?.cachedAt);
    expect(fixture.listCalls()).toBe(2);
  } finally {
    gate.resolve();
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a new PR list restores both SQLite pages while GitHub is blocked and refreshes the batch once", async () => {
  const numbers = Array.from({ length: 31 }, (_, index) => index + 1);
  const repositories = ["itsoltech/canopy", "itsoltech/other"];
  const fixture = projectPrFixture(numbers, () => "OPEN", { repositories });
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const gate = Promise.withResolvers<void>();
  const { prs } = gw.core.github.accounts;
  const { connectors } = gw.core;
  const restored = new ProjectPullRequestList(prs, connectors.connectReadAccount.bind(connectors));

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/restore");
    await prWorkspace(gw, "/repo/restore-other", projectId, "PR project", repositories[1]);
    const request = create(github.ListProjectPullRequestsRequestSchema, { projectId, limit: 100 });
    const first = await gw.api.listProjectPullRequests(request);
    expect(first.items).toHaveLength(62);
    expect(fixture.listCalls()).toBe(2);

    fixture.advance(300_001);
    numbers.push(32);
    fixture.browseWith(async (reads) => {
      if (reads.some((read) => read.after)) await gate.promise;
    });
    prs.client.memory.clear();
    using batches = spyOn(prs.client, "readBatch");
    const list = () => restored.list(gw.userId, async () => "", request, new AbortController().signal);
    const stale = await list();
    expect(stale.items.map((row) => row.number)).toEqual(
      numbers
        .slice(0, 31)
        .reverse()
        .flatMap((n) => [n, n]),
    );
    expect(stale.sources).toHaveLength(2);

    for (const [i, source] of stale.sources.entries()) {
      expect(source.status).toMatchObject({
        state: "ready",
        stale: true,
        refreshing: true,
        cachedAt: first.sources[i]?.status?.cachedAt,
        verifiedAt: first.sources[i]?.status?.verifiedAt,
      });
    }

    expect(
      await eventually(
        async () => fixture.listCalls(),
        (count) => count === 4,
      ),
    ).toBe(4);
    expect(fixture.browseRequests[2]?.map(({ name }) => name)).toEqual(repositories);
    expect((await list()).items).toEqual(stale.items);
    gate.resolve();
    const updated = await eventually(list, (page) => page.sources.every((source) => !source.status?.refreshing));
    expect(updated.items.map((row) => row.number)).toEqual(numbers.toReversed().flatMap((n) => [n, n]));
    expect(updated.sources.map((source) => source.status?.stale)).toEqual([false, false]);
    expect(batches.mock.calls.map(([batch]) => batch.priority)).toEqual(["background", "background"]);
  } finally {
    gate.resolve();
    await restored.stop();
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a cold list returns settled page one while the shared continuation is pending", async () => {
  const fixture = projectPrFixture(Array.from({ length: 34 }, (_, index) => index + 1));
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const gate = Promise.withResolvers<void>();

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/first-page");
    fixture.browseWith(async (reads) => {
      if (reads.some((read) => read.after)) await gate.promise;
    });

    const list = () => gw.api.listProjectPullRequests({ projectId, limit: 100 });
    const first = await list();
    expect(first.items.map((row) => row.number)).toEqual(Array.from({ length: 30 }, (_, index) => 34 - index));
    expect(first.sources[0]?.status).toMatchObject({ state: "partial", refreshing: true });
    expect(first.sources[0]?.status?.verifiedAt).toBeDefined();
    expect(fixture.listCalls()).toBe(2);

    gate.resolve();

    const complete = await eventually(
      () => list(),
      (result) => !result.sources[0]?.status?.refreshing,
    );

    expect(complete.items.map((row) => row.number)).toEqual(Array.from({ length: 34 }, (_, index) => 34 - index));
    expect(complete.sources[0]?.status).toMatchObject({ state: "ready", refreshing: false });
    expect(fixture.listCalls()).toBe(2);
  } finally {
    gate.resolve();
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a mapped repository stays available while a separate device catalogue refresh is blocked", async () => {
  const fixture = projectPrFixture();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/current-mapping");
    expect((await gw.api.listProjectPullRequests({ projectId })).items).toHaveLength(3);

    const other = await connectGitHub(gw, fixture, 102);
    await prWorkspace(gw, "/repo/waiting-catalogue", projectId, "PR project", "another-org/waiting");
    await gw.runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`UPDATE github_accounts SET catalog_verified_at=NULL WHERE id=${other}`,
      ),
    );

    fixture.catalogueWith((user) => {
      if (user !== 102) return;
      started.resolve();

      return gate.promise.then(() => Response.json({ total_count: 0, installations: [] }));
    });

    const list = await gw.api.listProjectPullRequests({ projectId, refresh: true });
    await started.promise;

    expect(list.items.map((row) => row.number)).toEqual([3, 2, 1]);
    expect(list.sources.find((source) => source.repositoryName === "another-org/waiting")?.status).toMatchObject({
      refreshing: true,
      diagnostics: [{ reason: "catalogue_refreshing" }],
    });
    expect(fixture.listCalls()).toBe(2);
  } finally {
    gate.resolve();
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("an MCP denial fences an in-flight collection, a warm filter and its cursor", async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let blockNext = false;
  let denied = false;

  const mcp = issueMcp(
    () => [{ name: "search_pull_requests", args: {} }],
    () => ({
      items: [1, 2].map((number) => ({
        number,
        title: "Private review",
        state: "open",
        html_url: `https://github.com/itsoltech/canopy/pull/${number}`,
        updated_at: "2026-12-01T10:00:00Z",
      })),
    }),
    async () => {
      if (blockNext) {
        blockNext = false;
        started.resolve();
        await finish.promise;

        return;
      }

      return denied ? new Response(null, { status: 403 }) : undefined;
    },
  );

  const gw = await startScriptedSqliteTestGateway({});

  try {
    const { projectId } = await prWorkspace(gw, "/repo/connector");
    await connectProjectPrMcp(gw, mcp, projectId);

    const list = (state: string, refresh = false) =>
      gw.api.listProjectPullRequests({ projectId, state, refresh, limit: 1 });

    const first = await list("open");
    expect(first.items.map((row) => row.title)).toEqual(["Private review"]);
    expect(first.nextCursor).toBeTruthy();
    blockNext = true;
    const pending = list("all", true);

    try {
      await started.promise;
      denied = true;
      const revoked = await list("closed", true);
      expect(
        revoked.sources.find((source) => source.accessKind === "mcp")?.status?.diagnostics.map((note) => note.reason),
      ).toEqual(["reconnect_required"]);
      expect(
        await prErrorCode(
          gw.api.listProjectPullRequests({ projectId, state: "open", limit: 1, cursor: first.nextCursor }),
        ),
      ).toBe(Code.FailedPrecondition);
      finish.resolve();
      expect((await pending).items).toEqual([]);
      expect((await list("open")).items).toEqual([]);
      expect((await list("all")).items).toEqual([]);
    } finally {
      finish.resolve();
      await Promise.allSettled([pending]);
    }
  } finally {
    await gw.close();
    await mcp.close();
  }
}, 30_000);

test("a denial during a PR cache read withholds buffered summaries and stale timeline pages", async () => {
  const fixture = readFixture();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const { account, pr } = await linkedRead(gw, fixture);
    const { prs } = gw.core.github.accounts;
    const cached = prs.client.cached.bind(prs.client);
    const scope = { repositoryId: "777", repositoryName: "itsoltech/canopy" };
    let target = "";

    using _cached = spyOn(prs.client, "cached").mockImplementation(async (row, key, repo) => {
      const result = await cached(row, key, repo);

      if (target && key.startsWith(target) && result?.payload) {
        target = "";
        await prs.client.invalidateRepository(account, scope);
      }

      return result;
    });

    await gw.api.listPullRequestTimeline({ pullRequestId: pr });
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql`UPDATE github_pr_cache SET expires_at=${new Date(0)} WHERE account_id=${account} AND cache_key LIKE 'timeline:%'`,
      ),
    );
    target = "timeline:";
    expect(await prErrorCode(gw.api.listPullRequestTimeline({ pullRequestId: pr }))).toBe(Code.PermissionDenied);
    expect(target).toBe("");

    await prs.load(scope.repositoryName, 42, true);
    target = "summary:";
    expect(await prErrorCode(prs.load(scope.repositoryName, 42))).toBe(Code.PermissionDenied);
    expect(target).toBe("");

    await prs.load(scope.repositoryName, 42, true);

    using projection = spyOn(prs, "pullRequestChanged").mockImplementationOnce(async () => {
      await prs.client.invalidateRepository(account, scope);

      return [];
    });

    expect(await prErrorCode(prs.get(pr))).toBe(Code.PermissionDenied);
    expect(projection).toHaveBeenCalledWith(pr);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("repository invalidation deletes the cached PR image HTML and attachment bytes", async () => {
  const url = "https://github.com/user-attachments/assets/fixture-image";
  const signed = "https://private-user-images.githubusercontent.com/1/image.png?jwt=fixture";

  const fixture = readFixture((query) =>
    query.includes("CanopyImageContent")
      ? Response.json({
          data: {
            node: { pullRequest: { id: "PR_fixture_42" }, bodyHTML: `<a href="${url}"><img src="${signed}"></a>` },
          },
        })
      : undefined,
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const { account, pr } = await linkedRead(gw, fixture);
    const { prs, http } = gw.core.github.accounts;
    const dataUrl = "data:image/png;base64,fixture";

    using download = spyOn(http, "attachment").mockResolvedValue({
      status: 200,
      headers: new Headers(),
      value: { dataUrl },
    });

    const request = { pullRequestId: pr, contentId: "COMMENT", url };
    expect((await gw.api.getPullRequestImage(request)).dataUrl).toBe(dataUrl);
    expect(download).toHaveBeenCalledTimes(1);

    const count = () =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql`SELECT cache_key FROM github_pr_cache WHERE account_id=${account}
        AND (cache_key LIKE '%image:%' OR cache_key LIKE '%image-content:%')`,
        ),
      );

    expect(await count()).toHaveLength(2);
    await prs.client.invalidateRepository(account, { repositoryId: "777", repositoryName: "itsoltech/canopy" });
    expect(await count()).toEqual([]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);
