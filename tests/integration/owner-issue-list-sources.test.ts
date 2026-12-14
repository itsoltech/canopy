import { str } from "@canopy/domain/json";
import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import { Option, Schema } from "effect";
import { create, toJsonString } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain/json";
import { createFlowIssues } from "../../apps/gateway/src/core/flow-issues.ts";
import { createOwnerIssueList } from "../../apps/gateway/src/api/ui-connectors.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { connectGitHub } from "./support/github-pr.ts";
import { projectPrRepository, prErrorCode, prWorkspace } from "./support/github-project-prs.ts";
import { readFixture } from "./support/github-read.ts";
import { issueBrowseGraph } from "./support/github-issue-graph.ts";
import {
  connectIssueMcp,
  issueStart,
  issueMcp,
  issueTime,
  linearMcp,
  linearRow,
  linearTool,
} from "./support/owner-issues.ts";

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

  const graph = issueBrowseGraph(
    () =>
      new Map([
        [
          projectPrRepository,
          {
            id: 777,
            issues: [
              { number: 1, title: "Native issue" },
              { number: 2, title: "Native PR", pull: true },
            ],
            ...(failing && { denied: "NOT_FOUND" as const }),
          },
        ],
      ]),
  );

  const fixture = readFixture(graph.handler);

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
    expect(graph.requests.flat().map(({ states, filterBy }) => [states, filterBy])).toEqual([[["OPEN"], {}]]);
    expect(fake.calls[0]?.args).toMatchObject({
      query: `is:issue repo:${projectPrRepository} is:open sort:updated-desc`,
    });

    const issue = page.items[0]!;
    const one = (await gw.api.createThread(issueStart(issue))).thread!.id;
    const two = (await gw.api.createThread(issueStart(issue, issue.otherSources[0]))).thread!.id;
    const both = await gw.api.listIssues({ state: "open", projectId: placement.projectId, includeThreads: true });
    expect(both.items[0]?.threadHistory?.threads.map((thread) => thread.threadId).sort()).toEqual([one, two].sort());
    failing = true;
    const cached = await gw.api.listIssues({ state: "open", projectId: placement.projectId });
    expect(cached.items.map(({ title }) => title)).toEqual(["Native issue"]);
    expect(graph.requests).toHaveLength(1);

    const fallback = await gw.api.listIssues({
      state: "open",
      projectId: placement.projectId,
      refresh: true,
      includeThreads: true,
    });

    expect(fallback.items[0]?.threadHistory?.threads.map((thread) => thread.threadId)).toEqual([two]);
    expect(fallback.items.map(({ title }) => title)).toEqual(["MCP issue"]);
    expect(fallback.items[0]?.canonicalKey).toBe(page.items[0]?.canonicalKey);
    const nativeStatus = fallback.sources.find((source) => source.source?.accountId === native)?.status;
    expect(nativeStatus?.state).toBe("unavailable");
    expect(nativeStatus?.verifiedAt).toBeUndefined();
    expect(nativeStatus?.diagnostics.map(({ reason, subject }) => [reason, subject])).toEqual([
      ["repository_not_found_or_inaccessible", projectPrRepository],
    ]);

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

test("Jira isolates identical keys, rate limits and priority changes per cloud and redacts issue text", async () => {
  let failSecond = false;
  let onlyAlpha = false;
  const priorities = new Map<string, { name: string }>();
  let callCount = 0;
  let secret = "";

  const fake = issueMcp(
    () => jiraTools,
    (tool, args) =>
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
                  priority: priorities.get(str(args["cloudId"])) ?? null,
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

  let now = Date.now();
  const gw = await startScriptedSqliteTestGateway({ github: { now: () => now } });
  const source = createFlowIssues(gw.core);

  try {
    const account = await connectIssueMcp(gw, fake, "atlassian");
    const { projectId } = await prWorkspace(gw, "/repo/jira");
    await gw.api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: account.revision,
      projectIds: [projectId],
    });
    secret = fake.tokens[0]!;
    priorities.set(cloudA, { name: `P1\n${secret}` });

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
    expect(before.items.map((row) => row.priority)).toEqual(["P1 [REDACTED]", ""]);
    expect(fake.calls.slice(1).map((call) => call.args)).toEqual(
      [cloudA, cloudB].map((cloudId) => ({
        cloudId,
        maxResults: 60,
        fields: ["summary", "description", "created", "updated", "assignee", "creator", "status", "priority"],
        jql:
          "assignee = currentUser() AND text ~ " +
          JSON.stringify('"hello\\" OR project = OTHER"') +
          " ORDER BY updated DESC, key ASC",
      })),
    );

    const thread = (await gw.api.createThread(issueStart(before.items[0]!))).thread!.id;

    const scoped = await gw.api.listIssues({
      sourceId: account.id,
      assignee: "me",
      query: 'hello" OR project = OTHER',
      includeThreads: true,
    });

    expect(scoped.items.map((row) => row.threadHistory?.threads.map((t) => t.threadId))).toEqual([[thread], []]);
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
    const calls = callCount;
    failSecond = false;
    now += 35_000;
    const waiting = await gw.api.listIssues({ sourceId: account.id });
    expect(waiting.items).toEqual(after.items);
    expect(waiting.sources[1]?.status?.state).toBe("rate_limited");
    expect(callCount).toBe(calls);
    now += 11_000;
    const first = await gw.api.listIssues({ limit: 1, sourceId: account.id, refresh: true });
    expect(first.nextCursor).toBeTruthy();
    onlyAlpha = true;
    expect(await prErrorCode(gw.api.listIssues({ limit: 1, sourceId: account.id, cursor: first.nextCursor }))).toBe(
      Code.FailedPrecondition,
    );

    onlyAlpha = false;
    const trigger = { kind: "issue", provider: "atlassian", projectId, event: "priorityChanged" } as const;
    const poll = (cursor: string) => source.poll(trigger, cursor, issueTime, AbortSignal.timeout(10_000));
    const baseline = await poll("");
    expect(baseline.events).toEqual([]);
    expect(baseline.cursor).not.toContain("P1 [REDACTED]");
    // Only Alpha had a known priority. A newly visible field in Beta cannot prove a change.
    priorities.set(cloudA, { name: "Escalated" });
    priorities.set(cloudB, { name: "Urgent" });
    const changed = await poll(baseline.cursor);
    expect(changed.events.map(({ url, priority }) => [url, priority])).toEqual([
      ["https://alpha.atlassian.net/browse/ABC-12", "Escalated"],
    ]);
  } finally {
    await source.dispose();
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

test("native access filters before GraphQL pagination and preserves its source across token renewal", async () => {
  let identityDenied = false;

  const issues = [
    ...Array.from({ length: 76 }, (_, index) => ({ number: index + 1, state: "CLOSED" as const })),
    { number: 100, title: "Old open issue", updatedAt: "2020-01-01T00:00:00Z", assignees: ["account-101"] },
  ];

  const graph = issueBrowseGraph(() => new Map([[projectPrRepository, { id: 777, issues }]]));

  const fixture = readFixture(graph.handler, (request) =>
    identityDenied && new URL(request.url).pathname === `/repos/${projectPrRepository}`
      ? Response.json({ message: "Repository unavailable" }, { status: 404 })
      : undefined,
  );

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const calls = () => graph.requests.flat().map(({ states, filterBy, after }) => [states, filterBy, after]);

  try {
    const id = await connectGitHub(gw, fixture);
    const first = await gw.api.listIssues({ sourceId: id, limit: 1 });
    expect(calls()).toEqual([
      [["OPEN", "CLOSED"], {}, ""],
      [["OPEN", "CLOSED"], {}, "50"],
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
    expect(calls().slice(2)).toEqual([[["OPEN"], { assignee: "account-101" }, ""]]);
    expect(await prErrorCode(gw.api.listIssues({ sourceId: id, limit: 1, cursor: first.nextCursor }))).toBe(
      Code.FailedPrecondition,
    );
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("only explicit native PAT repository mappings contribute to the list", async () => {
  const graph = issueBrowseGraph(
    () => new Map([[projectPrRepository, { id: 777, issues: [{ number: 11, title: "PAT issue" }] }]]),
  );

  const fixture = readFixture(graph.handler);
  const calls = graph.requests;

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

test("author, provider and selective refresh filters apply per source", async () => {
  const graph = issueBrowseGraph(
    () =>
      new Map([
        [
          projectPrRepository,
          {
            id: 777,
            issues: [
              { number: 1, author: "account-101" },
              { number: 2, author: "someone" },
            ],
          },
        ],
      ]),
  );

  const fixture = readFixture(graph.handler);

  const jira = issueMcp(
    () => jiraTools,
    (tool) =>
      tool === "getAccessibleAtlassianResources"
        ? [{ id: cloudA, url: "https://alpha.atlassian.net" }]
        : {
            isLast: true,
            issues: [
              {
                id: "1",
                key: "ABC-1",
                fields: {
                  summary: "Created here",
                  updated: issueTime,
                  status: { name: "In progress", statusCategory: { key: "indeterminate" } },
                  creator: { accountId: "acc-1", displayName: "Creator" },
                },
              },
            ],
          },
  );

  const alice = { ...linearRow(1, "started", "alice"), priority: 0 };
  const bob = { ...linearRow(2, "started", "bob"), priority: { value: 2, name: "High" } };
  const one = linearMcp([alice], "alice");
  const two = linearMcp([bob], "bob");
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const native = await connectGitHub(gw, fixture);
    await connectIssueMcp(gw, jira, "atlassian");
    const first = await connectIssueMcp(gw, one, "linear", "Alice");
    await connectIssueMcp(gw, two, "linear", "Bob");

    for (const invalid of [
      { author: "user:someone" },
      { provider: "gitlab" },
      { repository: "not a repository" },
      { repository: projectPrRepository, provider: "linear" },
      { refresh: true, cursor: "next" },
      { refreshSourceIds: ["not-an-id"] },
    ])
      expect(await prErrorCode(gw.api.listIssues(invalid))).toBe(Code.InvalidArgument);

    const mine = await gw.api.listIssues({ author: "me" });
    expect(mine.listContractVersion).toBe(2);
    expect(mine.availableRepositories).toEqual([projectPrRepository]);
    expect(graph.requests.flat().map(({ filterBy }) => filterBy)).toEqual([{ createdBy: "account-101" }]);
    expect(mine.items.map((row) => [row.key, row.authorKey, row.viewerIsAuthor]).sort()).toEqual([
      ["ABC-1", "acc-1", true],
      [`${projectPrRepository}#1`, "account-101", true],
    ]);
    const { jql } = Schema.decodeUnknownSync(Schema.Struct({ jql: Schema.String }))(jira.calls.at(-1)?.args);
    expect(jql).toContain("creator = currentUser()");

    const linear = mine.sources.filter(({ source }) => source?.provider === "linear");
    expect(linear.map(({ status }) => [status?.state, status?.diagnostics.map((d) => [d.reason, d.filters])])).toEqual([
      ["unsupported_filter", [["filter_unsupported", ["author"]]]],
      ["unsupported_filter", [["filter_unsupported", ["author"]]]],
    ]);

    const byUser = await gw.api.listIssues({ sourceId: native, author: "user:someone" });
    expect(byUser.items.map((row) => [row.key, row.viewerIsAuthor])).toEqual([[`${projectPrRepository}#2`, false]]);
    expect(graph.requests.at(-1)?.[0]?.filterBy).toEqual({ createdBy: "someone" });

    const trackers = await gw.api.listIssues({ provider: "linear" });
    expect(trackers.sources.map(({ source }) => source?.provider)).toEqual(["linear", "linear"]);
    expect(trackers.items.map(({ key, priority }) => [key, priority])).toEqual([
      ["LIN-1", "No priority"],
      ["LIN-2", "High"],
    ]);
    expect(trackers.availableRepositories).toEqual([projectPrRepository]);
    const counts = () => [one.calls.length, two.calls.length];
    const initial = counts();

    await gw.api.listIssues({ provider: "linear" });
    expect(counts()).toEqual(initial);
    alice.priority = 1;
    bob.priority = { value: 4, name: "Low" };
    const refreshed = await gw.api.listIssues({ provider: "linear", refreshSourceIds: [first.id] });
    expect(refreshed.items.map((row) => row.priority)).toEqual(["Urgent", "High"]);
    const selective = counts();
    expect(selective[0]).toBeGreaterThan(initial[0]!);
    expect(selective[1]).toBe(initial[1]);
    // Named sources take precedence over a global refresh: a selective retry reads only them.
    await gw.api.listIssues({ provider: "linear", refresh: true, refreshSourceIds: [first.id] });
    const named = counts();
    expect(named[0]).toBeGreaterThan(selective[0]!);
    expect(named[1]).toBe(selective[1]);
    await gw.api.listIssues({ provider: "linear", refresh: true });
    expect(counts()[1]).toBeGreaterThan(named[1]!);
  } finally {
    await gw.close();
    await fixture.close();
    await Promise.all([jira.close(), one.close(), two.close()]);
  }
}, 30_000);

/** Linear pages of 61 rows: a full first page of 60 and a second one. */
const rows = Array.from({ length: 61 }, (_, index) => linearRow(index + 1));

function linearPage(args: JsonObject) {
  const offset = Number(args["cursor"] || 0);
  const issues = rows.slice(offset, offset + Number(args["limit"]));
  const hasNextPage = offset + issues.length < rows.length;

  return { issues, hasNextPage, ...(hasNextPage && { cursor: String(offset + issues.length) }) };
}

test("a cold read keeps its first page when a later page passes the deadline", async () => {
  const hold = Promise.withResolvers<void>();
  let toolCalls = 0;

  // One stream pages in order, so every second call reads page 2: it waits past the collection deadline.
  const fake = issueMcp(
    () => [linearTool],
    (_tool, args) => linearPage(args),
    async () => {
      if (++toolCalls % 2 === 0) await hold.promise;

      return undefined;
    },
  );

  const gw = await startScriptedSqliteTestGateway();
  const list = createOwnerIssueList(gw.core, { foregroundMs: 200, collectionMs: 1_000 });

  try {
    const account = await connectIssueMcp(gw, fake);
    const request = create(connectors.ListIssuesRequestSchema, { sourceId: account.id, state: "all", limit: 100 });
    const read = () => list.list(gw.core.github.accounts.owner, async () => "", request, AbortSignal.timeout(10_000));
    let page = await read();
    expect(page.items).toEqual([]);

    for (let attempt = 0; attempt < 40 && !page.items.length; attempt++) {
      await Bun.sleep(50);
      page = await read();
    }

    expect(page.items).toHaveLength(60);
    expect(page.sources[0]?.status?.diagnostics.map(({ reason }) => reason)).toEqual(["deadline_exceeded"]);

    // The kept first page answers polls until its retry time instead of a new cold read.
    const calls = toolCalls;
    expect((await read()).items).toHaveLength(60);
    expect(toolCalls).toBe(calls);
  } finally {
    hold.resolve();
    await list.dispose();
    await gw.close();
    await fake.close();
  }
}, 30_000);

test("a structured 401 or 403 from a connector never serves earlier or cached rows", async () => {
  let status = 0;
  let allowed = Number.POSITIVE_INFINITY;
  let toolCalls = 0;

  const fake = issueMcp(
    () => [linearTool],
    (_tool, args) => linearPage(args),
    (id) => {
      if (++toolCalls <= allowed) return undefined;
      const content = [{ type: "text", text: "Request failed" }];

      return Response.json({ jsonrpc: "2.0", id, result: { isError: true, content, structuredContent: { status } } });
    },
  );

  const gw = await startScriptedSqliteTestGateway();

  // Denies every provider call after the next `after` ones with this structured status.
  const deny = (code: number, after = 0) => {
    status = code;
    allowed = toolCalls + after;
  };

  try {
    const account = await connectIssueMcp(gw, fake);
    const read = (refresh = false) => gw.api.listIssues({ sourceId: account.id, state: "all", limit: 100, refresh });

    const outcome = (page: connectors.ListIssuesResponse) => {
      const source = page.sources.find((entry) => entry.source?.accountId === account.id)?.status;

      return [page.items.length, source?.state, source?.diagnostics.map(({ reason }) => reason)];
    };

    expect((await read()).items).toHaveLength(61);

    deny(403);
    expect(outcome(await read(true))).toEqual([0, "unavailable", ["permission_denied"]]);

    deny(401);
    expect(outcome(await read(true))).toEqual([0, "reconnect_required", ["reconnect_required"]]);

    // The first page reads; the second is denied, so the first page's rows are dropped too.
    deny(403, 1);
    expect(outcome(await read(true))).toEqual([0, "unavailable", ["permission_denied"]]);
    expect(outcome(await read())).toEqual([0, "unavailable", ["permission_denied"]]);
  } finally {
    await gw.close();
    await fake.close();
  }
}, 30_000);

test("issue triggers check the project grant before reading and drain fresh changes across polls", async () => {
  const before = "2026-10-22T00:00:00Z";
  const since = "2026-10-23T00:00:00Z";

  const issues = Array.from({ length: 101 }, (_, i) => ({
    ...githubRow(i + 1, "Backlog item"),
    created_at: before,
  }));

  let incomplete = false;
  let unavailable = false;

  const fake = issueMcp(
    () => [githubTool],
    (_, args) => {
      const start = (Number(args["page"] ?? 1) - 1) * 60;

      return {
        items: issues.slice(start, start + 60),
        total_count: issues.length,
        incomplete_results: incomplete,
      };
    },
    () => (unavailable ? Response.json({}, { status: 503 }) : undefined),
  );

  const gw = await startScriptedSqliteTestGateway();
  let source = createFlowIssues(gw.core);

  try {
    const { projectId } = await prWorkspace(gw, "/repo/flow");
    const other = await prWorkspace(gw, "/repo/no-access", "", "Other");
    const account = await connectIssueMcp(gw, fake, "github");

    const granted = await gw.api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: account.revision,
      projectIds: [projectId],
    });

    const trigger = { kind: "issue", provider: "github", event: "created", projectId } as const;
    const signal = AbortSignal.timeout(20_000);
    const poll = (cursor: string) => source.poll(trigger, cursor, since, signal);
    const denied = await source.poll({ ...trigger, projectId: other.projectId }, "", since, signal);
    expect(denied.events).toEqual([]);
    expect(fake.calls).toEqual([]);

    const baseline = await poll("");
    expect(baseline.events).toEqual([]);
    expect(baseline.cursor).toBeTruthy();
    expect(baseline.cursor).not.toContain("Backlog item");
    // All rows have the same recent update timestamp. Only 11 were created after activation.
    issues.push({ ...githubRow(102, "Moved from another project"), created_at: before });

    const added = Array.from({ length: 11 }, (_, i) => ({
      ...githubRow(i + 980, "New issue"),
      created_at: issueTime,
    }));

    issues.push(...added);
    incomplete = true;
    const partial = await poll(baseline.cursor);
    expect(partial.events).toEqual([]);
    expect(partial.cursor).toBe(baseline.cursor);
    incomplete = false;
    const first = await poll(partial.cursor);
    expect(first.events).toHaveLength(10);
    // A cached page still contains the pending issue but cannot authorize a dispatch.
    unavailable = true;
    const stale = await poll(first.cursor);
    expect(stale.events).toEqual([]);
    expect(stale.cursor).toBe(first.cursor);
    unavailable = false;
    await source.dispose();
    source = createFlowIssues(gw.core);
    const second = await poll(first.cursor);
    expect(second.events).toHaveLength(1);
    expect([...first.events, ...second.events].map((event) => event.url).sort()).toEqual(
      added.map((issue) => issue.html_url).sort(),
    );
    const absent = issues.pop()!;
    const without = await poll(second.cursor);
    expect(without.events).toEqual([]);
    issues.push(absent);
    expect((await poll(without.cursor)).events).toEqual([]);

    const close = (cursor: string) => source.poll({ ...trigger, event: "closed" }, cursor, since, signal);
    const open = await close("");
    expect(open.events).toEqual([]);
    issues[0]!.state = "closed";
    const closed = await close(open.cursor);
    expect(closed.events.map((event) => [event.event, event.key])).toEqual([["closed", `${projectPrRepository}#1`]]);

    await gw.api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: granted.account!.revision,
      allProjects: false,
    });
    const calls = fake.calls.length;
    expect((await close(closed.cursor)).events).toEqual([]);
    expect(fake.calls).toHaveLength(calls);
  } finally {
    await source.dispose();
    await gw.close();
    await fake.close();
  }
}, 30_000);
