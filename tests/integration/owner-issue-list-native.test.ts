import { expect, test } from "bun:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { createOwnerIssueList } from "../../apps/gateway/src/api/ui-connectors.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectGitHub } from "./support/github-pr.ts";
import { projectPrRepository, prWorkspace } from "./support/github-project-prs.ts";
import { readFixture } from "./support/github-read.ts";
import { installationRepositories, issueBrowseGraph, type GraphRepository } from "./support/github-issue-graph.ts";
import { eventually } from "./support/scripted-worker.ts";
import { issueTime } from "./support/owner-issues.ts";

function row(repository: string, number: number) {
  return {
    number,
    title: `Issue ${number}`,
    state: "open",
    updated_at: issueTime,
    html_url: `https://github.com/${repository}/issues/${number}`,
  };
}

const canopy = (issues: GraphRepository["issues"]) =>
  new Map<string, GraphRepository>([[projectPrRepository, { id: 777, issues }]]);

test("an exhausted REST search budget never blocks a subsequent GraphQL Issues browse", async () => {
  const calls: string[] = [];
  const graph = issueBrowseGraph(() => canopy([{ number: 2 }]));

  const fixture = readFixture(
    (query, variables) => {
      const response = graph.handler(query, variables);

      if (response) calls.push("browse");

      return response;
    },
    (request) => {
      if (new URL(request.url).pathname !== "/search/issues") return undefined;
      calls.push("search");

      return Response.json(
        { items: [row(projectPrRepository, 1)], total_count: 1 },
        {
          headers: {
            "x-ratelimit-resource": "search",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-limit": "30",
            "x-ratelimit-reset": String(Math.floor(fixture.options.now!() / 1000) + 60),
          },
        },
      );
    },
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);
    const search = await gw.api.listIssues({ sourceId: account, query: "Issue 1" });
    expect(search.items.map((issue) => issue.key)).toEqual([`${projectPrRepository}#1`]);

    const limited = await gw.api.listIssues({ sourceId: account, query: "new search" });
    expect(limited.sources[0]?.status?.state).toBe("rate_limited");
    expect(limited.sources[0]?.status?.diagnostics.map(({ reason }) => reason)).toEqual(["rate_limited"]);
    expect(limited.sources[0]?.status?.verifiedAt).toBeUndefined();

    const core = await gw.api.listIssues({ sourceId: account, state: "open" });
    expect(core.items.map((issue) => issue.key)).toEqual([`${projectPrRepository}#2`]);
    expect(core.listContractVersion).toBe(2);
    expect(calls).toEqual(["search", "browse"]);
    fixture.advance(61_000);

    expect((await gw.api.listIssues({ sourceId: account, query: "new search" })).items).toHaveLength(1);
    expect(calls).toEqual(["search", "browse", "search"]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("repository selection precedes the native cap and text search batches scope across the account", async () => {
  const names = [...Array.from({ length: 36 }, (_, i) => `aaa/repo-${String(i).padStart(2, "0")}`), "zzz/app"];

  const repositories = new Map<string, GraphRepository>(
    names.map((name, i) => [name, { id: i + 700, issues: name === "zzz/app" ? [{ number: 40 }] : [] }]),
  );

  repositories.set("aaa/repo-35", { id: 735, issues: [{ number: 35 }] });
  const graph = issueBrowseGraph(() => repositories);
  const queries: string[] = [];
  const identityRest: string[] = [];

  const fixture = readFixture(graph.handler, (request) => {
    const { pathname, searchParams } = new URL(request.url);

    if (/^\/user\/installations\/\d+\/repositories$/.test(pathname)) return installationRepositories(repositories);

    if (pathname === "/search/issues") {
      const query = searchParams.get("q") ?? "";
      queries.push(query);

      const items = query.includes("repo:zzz/app")
        ? [row("zzz/app", 41), row("other/foreign", 43)]
        : [row("zzz/app", 42)];

      return Response.json({ items, total_count: items.length });
    }

    const repo = /^\/repos\/([^/]+\/[^/]+)$/.exec(pathname)?.[1];

    if (!repo) return;
    identityRest.push(repo);

    return Response.json({ id: repositories.get(repo)?.id, full_name: repo });
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);
    const project = await prWorkspace(gw, "/repo/late-catalogue-entry");
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE project_workspaces SET git_origin='github.com/zzz/app' WHERE id=${project.workspaceId}`,
      ),
    );

    const first = await gw.api.listIssues({ sourceId: account });
    expect(first.items.map((issue) => issue.key)).toEqual(["zzz/app#40"]);
    expect(first.items[0]?.workspaces.map((match) => match.workspace?.workspaceId)).toEqual([project.workspaceId]);
    expect(first.items[0]).toMatchObject({ repositoryName: "zzz/app", repositoryKey: "736" });
    const status = first.sources[0]?.status;
    expect(status?.state).toBe("partial");
    expect(
      status?.diagnostics.map(({ reason, unit, affectedCount, omittedCount }) => [
        reason,
        unit,
        affectedCount,
        omittedCount,
      ]),
    ).toEqual([["repository_limit", "repositories", 32, 5]]);
    expect(first.availableRepositories).toEqual([...names].sort());

    // Eight batched requests of at most four aliases, no identity preflight and no REST list.
    const browsed = graph.requests.flat().map(({ repository }) => repository);
    expect(new Set(browsed)).toEqual(new Set(["zzz/app", ...names.slice(0, 31)]));
    expect(graph.requests.map((batch) => batch.length)).toEqual(Array.from({ length: 8 }, () => 4));
    expect(identityRest).toEqual([]);

    const beyond = await gw.api.listIssues({ sourceId: account, repository: "AAA/repo-35" });
    expect(beyond.items.map((issue) => issue.key)).toEqual(["aaa/repo-35#35"]);
    expect(beyond.sources[0]?.status).toMatchObject({ state: "ready", diagnostics: [] });
    expect(beyond.availableRepositories).toHaveLength(names.length);
    expect(graph.requests.at(-1)?.map(({ repository }) => repository)).toEqual(["aaa/repo-35"]);

    const search = await gw.api.listIssues({ sourceId: account, query: "Selected work" });
    expect(search.items.map((issue) => issue.key)).toEqual(["zzz/app#41"]);
    expect(queries).toHaveLength(3);
    const scopes = queries.map((query) => query.match(/repo:[\w/.-]+/g) ?? []);
    expect(scopes[0]?.[0]).toBe("repo:zzz/app");
    expect(scopes.flat().map((part) => part.slice(5))).toEqual(["zzz/app", ...names.slice(0, 31)]);
    expect(scopes.every((parts) => parts.join(" ").length <= 256)).toBe(true);
    expect(queries.every((query) => query.includes('"Selected work" in:title,body'))).toBe(true);
    expect(identityRest).toEqual(["zzz/app"]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("GraphQL browse lists issues only and isolates denied, missing and disabled repositories", async () => {
  const repositories = new Map<string, GraphRepository>([
    [
      "acme/ok",
      {
        id: 11,
        issues: [
          { number: 1, author: "account-101" },
          { number: 2, pull: true },
        ],
      },
    ],
    ["acme/denied", { id: 12, issues: [{ number: 3 }], denied: "FORBIDDEN" }],
    ["acme/missing", { id: 13, issues: [{ number: 4 }], denied: "NOT_FOUND" }],
    ["acme/disabled", { id: 14, issues: [{ number: 5 }], hasIssuesEnabled: false }],
  ]);

  const graph = issueBrowseGraph(() => repositories);
  const rest: string[] = [];

  const fixture = readFixture(graph.handler, (request) => {
    const { pathname } = new URL(request.url);

    if (/^\/user\/installations\/\d+\/repositories$/.test(pathname)) return installationRepositories(repositories);

    const match = /^\/repos\/(acme\/[\w-]+)(\/issues)?$/.exec(pathname);

    if (!match) return;
    const name = match[1]!;
    rest.push(pathname);

    if (!match[2])
      return Response.json({ id: repositories.get(name)?.id, full_name: name, has_issues: name !== "acme/disabled" });

    if (name === "acme/disabled") return Response.json({ message: "Issues are disabled" }, { status: 410 });

    return Response.json([
      { ...row(name, 7), assignee: null, assignees: [] },
      { ...row(name, 8), assignee: null, assignees: [], pull_request: {} },
    ]);
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);
    const page = await gw.api.listIssues({ sourceId: account });
    expect(page.items.map((issue) => [issue.key, issue.authorKey, issue.viewerIsAuthor])).toEqual([
      ["acme/ok#1", "account-101", true],
    ]);
    expect(graph.requests.map((batch) => batch.length)).toEqual([4]);
    const status = page.sources[0]?.status;
    expect(status?.state).toBe("partial");
    expect(status?.verifiedAt).toBeDefined();
    expect(status?.diagnostics.map(({ reason, subject }) => [reason, subject]).sort()).toEqual([
      ["permission_denied", "acme/denied"],
      ["repository_not_found_or_inaccessible", "acme/missing"],
    ]);
    expect(page.sources[0]?.source).toMatchObject({ viewerKey: "account-101", viewerLabel: "account-101" });
    expect(page.sources[0]?.supportedFilters).toContain("author:me");

    const disabled = await gw.api.listIssues({ sourceId: account, repository: "acme/disabled" });
    expect(disabled.items).toEqual([]);
    expect(disabled.sources[0]?.status).toMatchObject({ state: "ready", detail: "", diagnostics: [] });

    // Unassigned keeps the REST list: pull requests are dropped and a 410 is empty only with disabled proof.
    const unassigned = await gw.api.listIssues({ sourceId: account, assignee: "unassigned", repository: "acme/ok" });
    expect(unassigned.items.map((issue) => issue.key)).toEqual(["acme/ok#7"]);
    const empty = await gw.api.listIssues({ sourceId: account, assignee: "unassigned", repository: "acme/disabled" });
    expect(empty.sources[0]?.status).toMatchObject({ state: "ready", diagnostics: [] });
    expect(rest).toEqual([
      "/repos/acme/ok/issues",
      "/repos/acme/ok",
      "/repos/acme/disabled/issues",
      "/repos/acme/disabled",
    ]);

    // An unverified device catalogue starts one refresh instead of returning a silent partial.
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql`UPDATE github_accounts SET catalog_verified_at=NULL WHERE id=${account}`),
    );
    const unverified = (await gw.api.listIssues({ sourceId: account })).sources[0]?.status;
    expect(unverified).toMatchObject({ state: "partial", refreshing: true });
    expect(unverified?.diagnostics.map(({ reason }) => reason)).toEqual(["catalogue_refreshing"]);
    expect(unverified?.verifiedAt).toBeUndefined();
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("lost access to one repository evicts the cached generation even when a sibling is rate-limited", async () => {
  const repositories = new Map<string, GraphRepository>([
    ["acme/a", { id: 21, issues: [{ number: 1 }] }],
    ["acme/b", { id: 22, issues: [{ number: 2 }] }],
  ]);

  const fixture = readFixture(issueBrowseGraph(() => repositories).handler, (request) =>
    /^\/user\/installations\/\d+\/repositories$/.test(new URL(request.url).pathname)
      ? installationRepositories(repositories)
      : undefined,
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = await connectGitHub(gw, fixture);

    const keys = async (refresh = false) =>
      (await gw.api.listIssues({ sourceId: account, refresh })).items.map((issue) => issue.key);

    expect((await keys()).sort()).toEqual(["acme/a#1", "acme/b#2"]);
    repositories.set("acme/a", { id: 21, issues: [{ number: 1 }], denied: "FORBIDDEN" });
    repositories.set("acme/b", { id: 22, issues: [{ number: 2 }], denied: "RATE_LIMITED" });

    expect(await keys(true)).not.toContain("acme/a#1");
    expect(await keys()).not.toContain("acme/a#1");
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a cold source restores both SQLite pages after coordinator restart and shares one refresh", async () => {
  let release = () => {};
  let gate = Promise.resolve();
  let refreshing = false;
  let continuing = false;
  const issues = Array.from({ length: 60 }, (_, i) => ({ number: i + 1 }));
  const graph = issueBrowseGraph(() => canopy(issues));

  const fixture = readFixture(async (query, variables) => {
    if (query.includes("CanopyIssueBrowse")) {
      if (refreshing && "after0" in variables) continuing = true;

      if (!refreshing || continuing) await gate;
    }

    return graph.handler(query, variables);
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  let list = createOwnerIssueList(gw.core, { foregroundMs: 200 });

  try {
    const account = await connectGitHub(gw, fixture);
    const owner = gw.core.github.accounts.owner;

    type ListRequest = MessageInitShape<typeof connectors.ListIssuesRequestSchema>;

    const read = (request: ListRequest) =>
      list.list(
        owner,
        async () => "",
        create(connectors.ListIssuesRequestSchema, request),
        AbortSignal.timeout(10_000),
      );

    const settled = async (request: ListRequest, done: (state: connectors.ListIssuesResponse) => boolean) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const page = await read(request);

        if (done(page)) return page;
        await Bun.sleep(20);
      }

      throw new Error("The source did not settle");
    };

    ({ promise: gate, resolve: release } = Promise.withResolvers<void>());
    const pending = await read({ sourceId: account, limit: 100 });
    expect(pending.items).toEqual([]);
    expect(pending.sources[0]?.status).toMatchObject({ state: "partial", refreshing: true, stale: false });
    expect(pending.sources[0]?.status?.verifiedAt).toBeUndefined();
    release();

    const fresh = await settled({ sourceId: account, limit: 100 }, (page) => !page.sources[0]?.status?.refreshing);
    expect(fresh.items).toHaveLength(60);
    expect(fresh.sources[0]?.status).toMatchObject({ state: "ready", stale: false });
    const cachedAt = fresh.sources[0]?.status?.cachedAt;
    expect(cachedAt).toEqual(fresh.sources[0]?.status?.verifiedAt);
    expect(graph.requests).toHaveLength(2);

    await list.dispose();
    list = createOwnerIssueList(gw.core, { foregroundMs: 0 });
    refreshing = true;
    fixture.advance(300_001);
    ({ promise: gate, resolve: release } = Promise.withResolvers<void>());
    const stale = await read({ sourceId: account, limit: 100 });
    expect(stale.items).toHaveLength(60);
    expect(stale.sources[0]?.status).toMatchObject({ stale: true, refreshing: true, cachedAt });
    expect(await eventually(async () => continuing, Boolean)).toBe(true);
    const during = await read({ sourceId: account, limit: 100 });
    expect(during.items).toEqual(fresh.items);
    expect(during.sources[0]?.status).toMatchObject({ stale: true, refreshing: true, cachedAt });
    release();

    const renewed = await settled({ sourceId: account, limit: 100 }, (page) => {
      const status = page.sources[0]?.status;

      return status?.state === "ready" && !status.refreshing && !status.stale;
    });

    expect(renewed.items).toEqual(fresh.items);
    expect(renewed.sources[0]?.status?.cachedAt?.seconds).toBeGreaterThan(cachedAt!.seconds);
    expect(graph.requests).toHaveLength(4);

    // Enough budget for an interactive read, but the background refresh must leave it untouched.
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE github_api_budgets SET remaining=100,limit_count=1000 WHERE resource='graphql'`,
      ),
    );
    fixture.advance(31_000);
    const limited = await settled({ sourceId: account, limit: 100 }, (page) => !page.sources[0]?.status?.refreshing);
    expect(limited.items).toEqual(fresh.items);
    expect(limited.sources[0]?.status?.diagnostics.map((note) => note.reason)).toEqual(["rate_limited"]);
    expect(limited.sources[0]?.status?.diagnostics[0]?.retryAt).toBeDefined();
    expect(graph.requests).toHaveLength(4);
  } finally {
    release();
    await list.dispose();
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("an in-flight continuation exposes verified SQLite rows and a deadline keeps them", async () => {
  const hold = Promise.withResolvers<void>();
  const graph = issueBrowseGraph(() => canopy(Array.from({ length: 60 }, (_, i) => ({ number: i + 1 }))));

  const fixture = readFixture(async (query, variables) => {
    if (query.includes("CanopyIssueBrowse") && "after0" in variables) await hold.promise;

    return graph.handler(query, variables);
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const list = createOwnerIssueList(gw.core, { foregroundMs: 250, collectionMs: 1_000 });

  try {
    const account = await connectGitHub(gw, fixture);
    const request = create(connectors.ListIssuesRequestSchema, { sourceId: account, limit: 100 });
    const read = () => list.list(gw.core.github.accounts.owner, async () => "", request, AbortSignal.timeout(10_000));
    let page = await read();
    expect(page.items).toHaveLength(50);
    expect(page.sources[0]?.status).toMatchObject({ state: "partial", refreshing: true });

    for (let attempt = 0; attempt < 50 && page.sources[0]?.status?.refreshing; attempt++) {
      await Bun.sleep(40);
      page = await read();
    }

    expect(page.sources[0]?.status?.refreshing).toBe(false);
    expect(page.items).toHaveLength(50);
    const status = page.sources[0]?.status;
    expect(status?.state).toBe("partial");
    expect(status?.verifiedAt).toBeDefined();
    expect(status?.diagnostics.map(({ reason, subject }) => [reason, subject])).toEqual([
      ["deadline_exceeded", projectPrRepository],
    ]);
  } finally {
    hold.resolve();
    await list.dispose();
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("only the chosen native account is paired with the workspace", async () => {
  const graph = issueBrowseGraph(() => canopy([{ number: 1 }]));
  const fixture = readFixture(graph.handler);
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const first = await connectGitHub(gw, fixture, 101);
    const chosen = await connectGitHub(gw, fixture, 102);
    const placement = await prWorkspace(gw, "/repo/selected-native");
    await gw.api.setGitHubRepositoryAccount({ repositoryName: projectPrRepository, accountId: chosen });

    const page = await gw.api.listIssues({ projectId: placement.projectId, sourceId: first });
    expect(page.items.map(({ workspaces }) => workspaces)).toEqual([[]]);

    const selected = await gw.api.listIssues({ projectId: placement.projectId, sourceId: chosen });
    expect(selected.items[0]?.workspaces).toMatchObject([
      { sourceId: chosen, workspace: { workspaceId: placement.workspaceId } },
    ]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("search identity checks revoke only confirmed repository denials and immutable ID changes", async () => {
  const repositories = new Map<string, GraphRepository>([
    ["acme/allowed", { id: 31, issues: [{ number: 1 }] }],
    ["acme/denied", { id: 32, issues: [{ number: 2 }] }],
    ["acme/malformed", { id: 33, issues: [{ number: 3 }] }],
  ]);

  const graph = issueBrowseGraph(() => repositories);

  const fixture = readFixture(
    (query, variables) => {
      if (!query.includes("CanopyIssueRepositoryIdentities")) return graph.handler(query, variables);
      const data: Record<string, { databaseId?: number; nameWithOwner: string } | null> = {};
      const errors = [];

      for (let i = 0; `name${i}` in variables; i++) {
        const repository = `acme/${variables[`name${i}`]}`;
        const alias = `r${i}`;

        if (repository === "acme/denied") {
          data[alias] = null;
          errors.push({ type: "FORBIDDEN", path: [alias] });
        } else if (repository === "acme/malformed") {
          data[alias] = { nameWithOwner: repository };
          errors.push({ type: "FORBIDDEN", path: [alias, "databaseId"] });
        } else data[alias] = { nameWithOwner: repository, databaseId: 31 };
      }

      return Response.json({ data, errors });
    },
    (request) => {
      const { pathname, searchParams } = new URL(request.url);

      if (/^\/user\/installations\/\d+\/repositories$/.test(pathname)) return installationRepositories(repositories);

      if (pathname === "/repos/acme/allowed") return Response.json({ id: 99, full_name: "acme/allowed" });

      if (pathname !== "/search/issues") return;

      const items = [...repositories.keys()].flatMap((name) =>
        searchParams.get("q")?.includes(`repo:${name}`) ? [row(name, 1)] : [],
      );

      return Response.json({ items, total_count: items.length });
    },
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const sourceId = await connectGitHub(gw, fixture);

    const slices = () =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{ repository: string }>`SELECT substr(cache_key,6,2) AS repository FROM github_pr_cache
        WHERE account_id=${sourceId} AND cache_key LIKE 'repo:%:module:%' ORDER BY repository`,
        ),
      );

    const browse = await gw.api.listIssues({ sourceId });
    expect(browse.items).toHaveLength(3);
    expect((await slices()).map((entry) => entry.repository)).toEqual(["31", "32", "33"]);
    const search = await gw.api.listIssues({ sourceId, query: "issue" });
    expect(search.items.map((item) => item.key)).toEqual(["acme/allowed#1"]);
    expect(search.sources[0]?.status?.diagnostics.map(({ subject, reason }) => [subject, reason]).sort()).toEqual([
      ["acme/denied", "permission_denied"],
      ["acme/malformed", "invalid_response"],
    ]);
    expect((await slices()).map((entry) => entry.repository)).toEqual(["31", "33"]);
    const rebound = await gw.api.listIssues({ sourceId, query: "issue", repository: "acme/allowed" });
    expect(rebound.items).toEqual([]);
    expect(rebound.sources[0]?.status?.diagnostics.map(({ reason }) => reason)).toEqual([
      "repository_identity_changed",
    ]);
    expect(await slices()).toEqual([{ repository: "33" }]);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);
