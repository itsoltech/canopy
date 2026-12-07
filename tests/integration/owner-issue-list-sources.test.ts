import { str } from "@canopy/domain/json";
import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import { Option, Schema } from "effect";
import { toJsonString } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectGitHub } from "./support/github-pr.ts";
import { projectPrRepository, prErrorCode, prWorkspace } from "./support/github-project-prs.ts";
import { readFixture } from "./support/github-read.ts";
import { connectIssueMcp, issueMcp, issueTime, linearMcp, linearRow, linearTool } from "./support/owner-issues.ts";

const githubTool = { name: "search_issues", args: { query: "string", perPage: "number", page: "integer" } };

function githubRow(number: number, title: string, state = "open", path = "issues") {
  return {
    number,
    title,
    state,
    updated_at: issueTime,
    html_url: `https://github.com/${projectPrRepository}/${path}/${number}`,
    assignee: { login: "test" },
  };
}

test("the native GitHub result wins, preserves both workspace choices and falls back to MCP", async () => {
  let failing = false;
  const calls: URLSearchParams[] = [];

  const fixture = readFixture(undefined, (request) => {
    const url = new URL(request.url);

    if (url.pathname !== `/repos/${projectPrRepository}/issues`) return;

    if (failing) return Response.json({ message: "provider error" }, { status: 404 });
    calls.push(url.searchParams);

    return Response.json(
      [githubRow(1, "Native issue"), githubRow(2, "Native PR disguised as an issue")].map((row) =>
        row.number === 2 ? { ...row, pull_request: {} } : row,
      ),
    );
  });

  const fake = issueMcp(
    () => [githubTool],
    () => ({
      total_count: 3,
      items: [
        githubRow(1, "MCP issue"),
        githubRow(2, "MCP PR", "open", "pull"),
        { ...githubRow(3, "Foreign repository"), html_url: "https://github.com/unrelated/project/issues/3" },
      ],
    }),
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const native = await connectGitHub(gw, fixture);
    const placement = await prWorkspace(gw, "/repo/issue-list");
    const account = await connectIssueMcp(gw, fake, "github");
    await gw.api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: account.revision,
      projectIds: [placement.projectId],
    });

    const page = await gw.api.listIssues({ state: "open", projectId: placement.projectId });
    expect(page.items.map(({ title }) => title)).toEqual(["Native issue"]);
    expect(page.items[0]?.source?.accountId).toBe(native);
    expect(page.items[0]?.otherSources.map((source) => source.accountId)).toEqual([account.id]);
    expect(page.items[0]?.workspaces.map((match) => [match.sourceId, match.workspace?.workspaceId]).sort()).toEqual(
      [
        [native, placement.workspaceId],
        [account.id, placement.workspaceId],
      ].sort(),
    );
    expect(calls.map((params) => params.get("state"))).toEqual(["open"]);
    expect(fake.calls[0]?.args).toMatchObject({
      query: `is:issue repo:${projectPrRepository} is:open sort:updated-desc`,
    });

    failing = true;
    fixture.advance(31_000);
    const fallback = await gw.api.listIssues({ state: "open", projectId: placement.projectId });
    expect(fallback.items.map(({ title }) => title)).toEqual(["MCP issue"]);
    expect(fallback.items[0]?.canonicalKey).toBe(page.items[0]?.canonicalKey);
    expect(fallback.sources.find((source) => source.source?.accountId === native)?.status?.state).toBe("unavailable");

    const injection = await gw.api.listIssues({ sourceId: account.id, query: '" OR repo:unrelated/project is:pr' });
    expect(injection.items.every((row) => row.key.startsWith(projectPrRepository))).toBe(true);
    expect(fake.calls.at(-1)?.args).toMatchObject({
      query: `is:issue repo:${projectPrRepository} "OR repo unrelated project is pr" in:title,body sort:updated-desc`,
    });
  } finally {
    await gw.close();
    await fixture.close();
    await fake.close();
  }
}, 30_000);

const cloudA = "1a9e3687-85d3-4f75-b046-34910bc86864";
const cloudB = "9a1025ce-7301-4d81-a7de-bf9e02b697c5";

const jiraTools = [
  { name: "getAccessibleAtlassianResources", args: {} },
  {
    name: "searchJiraIssuesUsingJql",
    args: {
      cloudId: "string",
      jql: "string",
      fields: "array",
      maxResults: "number",
      nextPageToken: "string",
    },
  },
];

test("Jira separates identical keys, rate-limits one cloud and redacts any remaining issue text", async () => {
  let failSecond = false;
  let onlyAlpha = false;
  let callCount = 0;
  let secret = "";

  const fake = issueMcp(
    () => jiraTools,
    (tool) =>
      tool === "getAccessibleAtlassianResources"
        ? [
            { id: cloudA, url: "https://alpha.atlassian.net" },
            ...(onlyAlpha ? [] : [{ id: cloudB, url: "https://beta.atlassian.net" }]),
          ]
        : {
            isLast: true,
            issues: [
              {
                id: "912",
                key: "ABC-12",
                fields: {
                  summary: `Shared key ${secret}`,
                  updated: issueTime,
                  status: { name: "In progress", statusCategory: { key: "indeterminate" } },
                  assignee: { accountId: "acc-123", displayName: "Assignee" },
                },
              },
            ],
          },
    () => {
      callCount++;

      if (failSecond && callCount % 3 === 0)
        return Response.json(
          { message: `Vendor diagnostics ${secret}` },
          { status: 429, headers: { "Retry-After": "45" } },
        );

      return undefined;
    },
  );

  const gw = await startScriptedSqliteTestGateway();

  try {
    const account = await connectIssueMcp(gw, fake, "atlassian");
    secret = fake.tokens[0]!;

    const before = await gw.api.listIssues({
      sourceId: account.id,
      assignee: "me",
      query: 'hello" OR project = OTHER',
    });

    expect(before.items.map((row) => [row.key, row.url])).toEqual([
      ["ABC-12", "https://alpha.atlassian.net/browse/ABC-12"],
      ["ABC-12", "https://beta.atlassian.net/browse/ABC-12"],
    ]);
    expect(before.items.map((row) => row.title)).toEqual(["Shared key [REDACTED]", "Shared key [REDACTED]"]);
    expect(fake.calls.slice(1).map((call) => call.args)).toEqual(
      [cloudA, cloudB].map((cloudId) => ({
        cloudId,
        maxResults: 60,
        fields: ["summary", "description", "updated", "assignee", "status"],
        jql:
          "assignee = currentUser() AND text ~ " +
          JSON.stringify('"hello\\" OR project = OTHER"') +
          " ORDER BY updated DESC, key ASC",
      })),
    );

    failSecond = true;
    const after = await gw.api.listIssues({ sourceId: account.id });
    expect(fake.calls.at(-1)?.args).toMatchObject({
      cloudId: cloudA,
      jql: 'updated >= "1970-01-01" ORDER BY updated DESC, key ASC',
    });
    expect(after.items.map((row) => row.url)).toEqual(["https://alpha.atlassian.net/browse/ABC-12"]);
    expect(after.sources.map(({ source, status }) => [source?.tenantKey, status?.state])).toEqual([
      [cloudA, "ready"],
      [cloudB, "rate_limited"],
    ]);
    expect(after.sources[1]?.status?.retryAt?.seconds).toBeGreaterThan(BigInt(Math.floor(Date.now() / 1000) + 35));
    expect(toJsonString(connectors.ListIssuesResponseSchema, after)).not.toContain(secret);
    failSecond = false;
    const first = await gw.api.listIssues({ limit: 1, sourceId: account.id });
    expect(first.nextCursor).toBeTruthy();
    onlyAlpha = true;
    expect(await prErrorCode(gw.api.listIssues({ limit: 1, sourceId: account.id, cursor: first.nextCursor }))).toBe(
      Code.FailedPrecondition,
    );
  } finally {
    await gw.close();
    await fake.close();
  }
}, 30_000);

test("filters are dispatched before paging and user identity stays scoped to each account", async () => {
  const gw = await startScriptedSqliteTestGateway();
  const closed = Array.from({ length: 76 }, (_, index) => linearRow(index + 1, "completed"));

  const one = linearMcp(
    [...closed, linearRow(100, "started", "alice", "2020-01-01T00:00:00Z"), linearRow(102, "custom-event", "alice")],
    "alice",
  );

  const two = linearMcp([linearRow(200, "started", "bob"), linearRow(201, "started", "alice")], "bob");
  let showWrite = true;

  const unavailable = issueMcp(
    () => (showWrite ? [{ ...linearTool, readOnly: false }] : []),
    () => null,
  );

  try {
    const first = await connectIssueMcp(gw, one, "linear", "Alice");
    const second = await connectIssueMcp(gw, two, "linear", "Bob");
    const empty = await connectIssueMcp(gw, unavailable, "linear", "Write only");

    const open = await gw.api.listIssues({ state: "open", sourceId: first.id });
    expect(open.items.map((row) => row.key)).toEqual(["LIN-100"]);
    const readFilter = Schema.decodeUnknownOption(Schema.Struct({ state: Schema.optional(Schema.String) }));
    expect(one.calls.some((call) => Option.getOrUndefined(readFilter(call.args))?.state === "started")).toBe(true);

    const mine = await gw.api.listIssues({ state: "open", assignee: "me" });
    expect(mine.items.map((row) => [row.source?.accountId, row.assigneeKey])).toEqual([
      [second.id, "bob"],
      [first.id, "alice"],
    ]);
    expect(await prErrorCode(gw.api.listIssues({ assignee: "user:alice" }))).toBe(Code.InvalidArgument);
    const all = await gw.api.listIssues({ sourceId: first.id, limit: 1 });
    expect(all.items[0]?.state).toBe("closed");

    const next = await gw.api.listIssues({ sourceId: first.id, limit: 1, cursor: all.nextCursor });
    expect(next.items[0]?.key).not.toBe(all.items[0]?.key);
    const unknownWorkflow = await gw.api.listIssues({ sourceId: first.id, query: "LIN-102" });
    expect(unknownWorkflow.items.map((row) => row.state)).toEqual(["unknown"]);

    await gw.api.disconnectConnector({ accountId: first.id });
    expect(await prErrorCode(gw.api.listIssues({ sourceId: first.id, limit: 1, cursor: all.nextCursor }))).toBe(
      Code.FailedPrecondition,
    );
    const callCount = one.calls.length;
    expect((await gw.api.listIssues({ sourceId: first.id })).sources[0]?.status?.state).toBe("reconnect_required");
    expect(one.calls).toHaveLength(callCount);

    for (const writeOnly of [true, false]) {
      showWrite = writeOnly;
      expect((await gw.api.listIssues({ sourceId: empty.id })).sources[0]?.status?.state).toBe("unsupported");
      expect(unavailable.calls).toEqual([]);
    }
  } finally {
    await gw.close();
    await Promise.all([one.close(), two.close(), unavailable.close()]);
  }
}, 30_000);

test("native access filters before REST pagination and preserves its source across token renewal", async () => {
  let identityDenied = false;
  const calls: [string | null, string | null, string | null][] = [];

  const allIssues = [
    ...Array.from({ length: 76 }, (_, index) => githubRow(index + 1, "Closed issue", "closed")),
    { ...githubRow(100, "Old open issue"), updated_at: "2020-01-01T00:00:00Z", assignee: { login: "account-101" } },
  ];

  const fixture = readFixture(undefined, (request) => {
    const { pathname, searchParams } = new URL(request.url);

    if (identityDenied && pathname === `/repos/${projectPrRepository}`)
      return Response.json({ message: "Repository unavailable" }, { status: 404 });

    if (pathname !== `/repos/${projectPrRepository}/issues`) return;
    const state = searchParams.get("state");
    const assignee = searchParams.get("assignee");
    const page = searchParams.get("page");
    calls.push([state, assignee, page]);
    const size = Number(searchParams.get("per_page"));
    const start = (Number(page) - 1) * size;

    return Response.json(
      allIssues
        .filter((row) => (state === "all" || row.state === state) && (!assignee || row.assignee.login === assignee))
        .slice(start, start + size),
    );
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const id = await connectGitHub(gw, fixture);
    const first = await gw.api.listIssues({ sourceId: id, limit: 1 });
    expect(calls).toEqual([
      ["all", null, "1"],
      ["all", null, "2"],
    ]);
    expect(first.nextCursor).toBeTruthy();
    identityDenied = true;
    expect(await prErrorCode(gw.api.listIssues({ sourceId: id, limit: 1, cursor: first.nextCursor }))).toBe(
      Code.FailedPrecondition,
    );
    identityDenied = false;

    const before = (await gw.api.listGitHubAccounts({})).accounts.find((row) => row.id === id)?.revision;
    fixture.advance(8 * 3_600_000);
    const next = await gw.api.listIssues({ sourceId: id, assignee: "me", state: "open" });
    const after = (await gw.api.listGitHubAccounts({})).accounts.find((row) => row.id === id)?.revision;
    expect(after).toBe(before! + 1n);
    expect(next.items.map(({ title, source }) => [title, source?.sourceId])).toEqual([["Old open issue", id]]);
    expect(next.sources[0]?.status?.state).toBe("ready");
    expect(calls.slice(2)).toEqual([["open", "account-101", "1"]]);
    expect(await prErrorCode(gw.api.listIssues({ sourceId: id, limit: 1, cursor: first.nextCursor }))).toBe(
      Code.FailedPrecondition,
    );
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("only explicit native PAT repository mappings contribute to the list", async () => {
  const calls: string[] = [];

  const fixture = readFixture(undefined, (request) => {
    const url = new URL(request.url);

    if (url.pathname !== `/repos/${projectPrRepository}/issues`) return;
    calls.push(url.pathname);

    return Response.json([githubRow(11, "PAT issue")]);
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const account = (
      await gw.api.saveConnectorAccount({
        connectorType: "github",
        name: "Explicit PAT",
        authKind: "headers",
        token: fixture.pat(202),
      })
    ).account!;

    expect((await gw.api.listGitHubAccounts({})).accounts).toEqual([]);
    const pat = (await gw.api.useGitHubPat({ connectorAccountId: account.id })).account!;
    expect((await gw.api.listIssues({})).items).toEqual([]);
    expect(calls).toEqual([]);

    await gw.api.setGitHubRepositoryAccount({ repositoryName: projectPrRepository, accountId: pat.id });
    const page = await gw.api.listIssues({});
    expect(page.items.map(({ key, source }) => [key, source?.kind, source?.accountId])).toEqual([
      [`${projectPrRepository}#11`, "native", pat.id],
    ]);
    expect(page.sources.map(({ source }) => source?.sourceId)).toEqual([pat.id]);
    expect((await gw.api.listIssues({ sourceId: account.id })).sources).toEqual([]);
    expect(calls).toHaveLength(1);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("GitHub MCP requires a resolvable identity and readable assignee data", async () => {
  const gw = await startScriptedSqliteTestGateway();
  let readOnly = true;

  const fake = issueMcp(
    () => [{ ...githubTool, readOnly }],
    () => ({
      items: [
        {
          number: 31,
          title: "Unknown assignee",
          state: "open",
          updated_at: issueTime,
          html_url: `https://github.com/${projectPrRepository}/issues/31`,
        },
      ],
      total_count: 1,
    }),
  );

  try {
    const placement = await prWorkspace(gw, "/repo/github-filter-identity");
    const account = await connectIssueMcp(gw, fake, "github");
    const query = { projectId: placement.projectId, sourceId: account.id };
    const mine = await gw.api.listIssues({ ...query, assignee: "me" });
    expect(mine.sources[0]?.status?.state).toBe("unsupported_filter");
    expect(fake.calls).toEqual([]);

    const assigned = await gw.api.listIssues({ ...query, assignee: "unassigned" });
    expect(assigned.sources[0]?.status?.state).toBe("unsupported_filter");
    expect(assigned.items).toEqual([]);
    expect(fake.calls).toHaveLength(1);

    readOnly = false;
    const denied = await gw.api.listIssues(query);
    expect(denied.sources[0]?.status?.state).toBe("unsupported");
    expect(fake.calls).toHaveLength(1);
  } finally {
    await gw.close();
    await fake.close();
  }
}, 30_000);

test("Jira retries an invalid or absent issue key as text and refuses a write-only search", async () => {
  const gw = await startScriptedSqliteTestGateway();
  let readOnly = true;
  let callCount = 0;
  let badKey = true;

  const fake = issueMcp(
    () => jiraTools.map((tool) => ({ ...tool, readOnly: tool.name === "getAccessibleAtlassianResources" || readOnly })),
    (tool, args) => {
      if (tool === "getAccessibleAtlassianResources") return [{ id: cloudA, url: "https://alpha.atlassian.net" }];

      if (str(args["jql"]).includes("key =")) return { isLast: true, issues: [] };

      return {
        isLast: true,
        issues: [
          {
            id: "912",
            key: "ABC-12",
            fields: {
              summary: "Document UTF-8 and ABC-1",
              updated: issueTime,
              status: { name: "In progress", statusCategory: { key: "indeterminate" } },
            },
          },
        ],
      };
    },
    () => {
      callCount++;

      return badKey && callCount === 2 ? Response.json({ message: "Invalid issue key" }, { status: 400 }) : undefined;
    },
  );

  try {
    const account = await connectIssueMcp(gw, fake, "atlassian");

    for (const query of ["utf-8", "ABC-1"]) {
      const page = await gw.api.listIssues({ query, sourceId: account.id, state: "open" });
      expect(page.items.map((issue) => issue.key)).toEqual(["ABC-12"]);
      expect(fake.calls.at(-1)?.args).toMatchObject({
        jql: `statusCategory in ("To Do", "In Progress") AND text ~ ${JSON.stringify(`"${query}"`)} ORDER BY updated DESC, key ASC`,
      });
      badKey = false;
    }

    expect(fake.calls.at(-2)?.args).toMatchObject({ jql: expect.stringContaining('key = "ABC-1"') });
    readOnly = false;
    const calls = fake.calls.length;
    expect((await gw.api.listIssues({ sourceId: account.id })).sources[0]?.status?.state).toBe("unsupported");
    expect(fake.calls.slice(calls).map(({ name }) => name)).toEqual(["getAccessibleAtlassianResources"]);
  } finally {
    await gw.close();
    await fake.close();
  }
}, 30_000);
