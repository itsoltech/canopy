import { create } from "@bufbuild/protobuf";
import { moduleLists } from "@canopy/contracts";
import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import { parseObject } from "@canopy/domain/json";
import {
  MODULE_LIST_HOME,
  OWNER_ISSUE_LIST_CAPABILITY,
  OWNER_ISSUE_LIST_V2_CAPABILITY,
  PROJECT_PR_LIST_CAPABILITY,
  PROJECT_PR_LIST_V2_CAPABILITY,
  qualifyId,
} from "@canopy/domain/computers";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { startComputerLinks } from "../../apps/gateway/src/core/computer-links.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { gatewayFailure } from "../../apps/web/src/lib/server/gateway-errors.ts";
import { listProjectPullRequests, type PullRequestFilters } from "../../apps/web/src/lib/server/github-project-prs.ts";
import { listIssues, type IssueListFilters } from "../../apps/web/src/lib/server/issue-list.ts";
import { ModuleListSession } from "../../apps/web/src/lib/server/module-list-session.ts";
import { eventually } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import {
  connectIssueMcp,
  issueMcp,
  issueStart,
  issueProject,
  linearMcp,
  linearRow,
  linearTool,
  type IssueFixture,
} from "./support/owner-issues.ts";
import { connectGitHub } from "./support/github-pr.ts";
import {
  connectProjectPrMcp,
  projectPrFixture,
  projectPrMcp,
  projectPrRepository,
  prErrorCode,
  prWorkspace,
} from "./support/github-project-prs.ts";

async function desktop(fixture = projectPrFixture([]), omitCapabilities: readonly string[] = []) {
  const gateway = await startScriptedSqliteTestGateway({ role: "desktop", github: fixture.options });
  const store = new ComputerStore(gateway.runtime, gateway.userId, gateway.secretsKey);
  const network = new NetworkAccess({ role: "desktop", store, host: "127.0.0.1" });
  gateway.core.network = network;

  async function close() {
    await network.close();
    await gateway.close();
    await fixture.close();
  }

  try {
    await startComputerLinks(gateway.core, store, network, undefined);
    const links = gateway.core.computers!;

    if (omitCapabilities.length) {
      const current = links.hello.bind(links);
      links.hello = () => {
        const hello = current();
        hello.capabilities = hello.capabilities.filter((value) => !omitCapabilities.includes(value));

        return hello;
      };
    }

    await network.start();
    await gateway.api.updateNetworkAccess({ action: "set_enabled", enabled: true });
    const nodeId = links.hello().nodeId;
    const homeId = qualifyId(MODULE_LIST_HOME, nodeId);

    return { gateway, network, fixture, links, homeId, nodeId, close };
  } catch (cause) {
    await close();
    throw cause;
  }
}

type Desktop = Awaited<ReturnType<typeof desktop>>;

async function pair(client: Desktop, home: Desktop, shareConfig = false) {
  const invitation = await home.gateway.api.createComputerPairing({ shareConfig });
  await client.gateway.api.linkComputer({
    address: home.links.addresses[0]!,
    code: invitation.code,
    shareConfig,
  });
  const reachable = await eventually(async () => client.links.reachable().includes(home.nodeId), Boolean, 15_000);
  expect(reachable).toBe(true);
}

test("the BFF merges real home pages, qualifies local ID collisions and drops inaccessible pages", async () => {
  const localNumbers = [1, 3, 5];
  const a = await desktop(projectPrFixture(localNumbers));
  const b = await desktop(projectPrFixture([2, 3, 4, 6]));
  const legacy = await desktop(projectPrFixture([]), [PROJECT_PR_LIST_CAPABILITY, PROJECT_PR_LIST_V2_CAPABILITY]);
  const session = new ModuleListSession();
  const api = a.gateway.api;
  const mcp = projectPrMcp();
  const signal = new AbortController().signal;

  const page = (cursor = "") =>
    listProjectPullRequests(
      session,
      api,
      api,
      {
        projectId: "",
        query: "",
        state: "all",
        limit: 2,
        cursor,
      },
      signal,
    );

  try {
    await Promise.all([connectGitHub(a.gateway, a.fixture), connectGitHub(b.gateway, b.fixture)]);
    await prWorkspace(a.gateway, "/repo/local-project");
    const remote = await prWorkspace(b.gateway, "/repo/remote-project");
    await pair(a, b);
    await pair(a, legacy);
    expect(a.links.capabilities(b.nodeId)).toContain(PROJECT_PR_LIST_CAPABILITY);

    const collision = crypto.randomUUID();

    for (const { gateway } of [a, b])
      await gateway.runtime.runPromise(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) =>
            sql`INSERT INTO github_pull_requests(id,owner_user_id,repository_id,repository_name,number,node_id,created_at)
        VALUES (${collision},${gateway.userId},'777',${projectPrRepository},3,'PR_fixture_3',${new Date()})`,
        ),
      );

    const first = await page();
    expect(first.items.map((row) => [row.number, row.homeId])).toEqual([
      [6, b.homeId],
      [5, ""],
    ]);
    expect(first.homes).toContainEqual({ homeId: legacy.homeId, label: expect.any(String), state: "unsupported" });
    localNumbers.push(7);
    a.fixture.advance(31_000);
    const stale = await page();
    expect(stale.items.map(({ number, homeId }) => [number, homeId])).toEqual([
      [6, b.homeId],
      [5, ""],
    ]);
    expect(stale.sources.find(({ homeId }) => !homeId)?.status).toMatchObject({ stale: true, refreshing: true });
    expect((await eventually(page, ({ items }) => items[0]?.number === 7)).items[0]?.number).toBe(7);

    const numbers: [number, string][] = [];
    let cursor = first.nextCursor;

    for (let index = 0; index < 3; index++) {
      const next = await page(cursor);
      numbers.push(...next.items.map((row): [number, string] => [row.number, row.homeId]));
      cursor = next.nextCursor;
    }

    expect(cursor).toBe("");
    expect(numbers).toEqual([
      [4, b.homeId],
      [3, ""],
      [3, b.homeId],
      [2, b.homeId],
      [1, ""],
    ]);
    localNumbers.pop();
    a.fixture.advance(31_000);
    expect((await eventually(page, ({ items }) => items[0]?.number === 6)).items[0]?.number).toBe(6);

    const remoteProject = qualifyId(remote.projectId, b.nodeId);
    const selected = await api.listProjectPullRequests({ homeId: b.homeId, projectId: remoteProject, query: "#3" });
    const row = selected.items[0]!;
    expect(row.workspaces[0]).toMatchObject({
      projectId: remoteProject,
      workspaceId: qualifyId(remote.workspaceId, b.nodeId),
    });

    for (const invalid of [
      { homeId: b.homeId, projectId: qualifyId(remote.projectId, legacy.nodeId) },
      { homeId: b.homeId, projectId: `local:${remote.projectId}` },
      { homeId: qualifyId(crypto.randomUUID(), b.nodeId), projectId: remoteProject },
    ]) {
      expect(await prErrorCode(api.listProjectPullRequests(invalid))).toBe(Code.InvalidArgument);
    }

    expect(
      await prErrorCode(
        api.listProjectPullRequests({
          homeId: b.homeId,
          projectId: remoteProject,
          query: "#4",
          cursor: selected.snapshot,
        }),
      ),
    ).toBe(Code.FailedPrecondition);
    expect(await prErrorCode(api.listProjectPullRequests({ query: "#3", cursor: selected.snapshot }))).toBe(
      Code.FailedPrecondition,
    );

    expect(row.sourceId).toEndWith(b.homeId.slice(-17));

    const { destination } = await api.resolveProjectPullRequest({
      homeId: b.homeId,
      repositoryName: row.repositoryName,
      repositoryKey: row.repositoryKey,
      number: row.number,
      sourceId: row.sourceId,
    });

    expect(destination).toEqual({ case: "pullRequestId", value: qualifyId(collision, b.nodeId) });
    expect((await api.getPullRequest({ pullRequestId: collision })).summary?.ref?.id).toBe(collision);
    expect((await api.getPullRequest({ pullRequestId: qualifyId(collision, b.nodeId) })).summary?.ref?.id).toBe(
      qualifyId(collision, b.nodeId),
    );

    const account = await connectProjectPrMcp(b.gateway, mcp, remote.projectId);
    const beforeRevocation = await page();
    await b.gateway.api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: account.revision,
      allProjects: false,
    });
    expect(await prErrorCode(page(beforeRevocation.nextCursor))).toBe(Code.FailedPrecondition);

    const beforeOffline = await page();
    await b.gateway.api.updateNetworkAccess({ action: "set_enabled", enabled: false });
    // Either side may have dialled the existing connection; close the home's running links as well.
    await b.links.close();

    const offline = await eventually(
      () => api.getComputers({}),
      (r) => r.peers.find((p) => p.nodeId === b.nodeId)?.status !== "connected",
      15_000,
    );

    expect(offline.peers.find((p) => p.nodeId === b.nodeId)?.status).not.toBe("connected");
    const afterOffline = await page(beforeOffline.nextCursor);
    expect(afterOffline.homes.find((home) => home.homeId === b.homeId)?.state).toBe("offline");
    expect(afterOffline.items.map((row) => [row.number, row.homeId])).toEqual([
      [3, ""],
      [1, ""],
    ]);
  } finally {
    session.close();
    await Promise.allSettled([a.close(), b.close(), legacy.close(), mcp.close()]);
  }
}, 60_000);

test("one Share onward hop serves read-only PR RPCs and revokes an outstanding BFF cursor", async () => {
  const origin = await desktop();
  const relay = await desktop();
  const home = await desktop(projectPrFixture([1, 2]));
  const session = new ModuleListSession();
  const api = origin.gateway.api;
  const signal = new AbortController().signal;

  const page = (cursor = "") =>
    listProjectPullRequests(
      session,
      api,
      api,
      {
        projectId: "",
        query: "",
        state: "all",
        limit: 1,
        cursor,
      },
      signal,
    );

  const grant = (nodes: string[]) =>
    relay.gateway.api.manageComputer({
      action: "share_onward",
      nodeId: origin.nodeId,
      shareOnwardNodeIds: nodes,
    });

  try {
    await connectGitHub(home.gateway, home.fixture);
    await prWorkspace(home.gateway, "/repo/relay");
    await pair(origin, relay);
    await pair(home, relay);
    await grant([home.nodeId]);
    expect(await eventually(async () => origin.links.reachable().includes(home.nodeId), Boolean, 15_000)).toBe(true);
    const first = await page();
    expect(first.nextCursor).toBeTruthy();
    expect(first.items.map((row) => [row.number, row.homeId])).toEqual([[2, home.homeId]]);
    const [row] = first.items;

    const result = await api.resolveProjectPullRequest({
      homeId: row!.homeId,
      repositoryName: row!.repositoryName,
      repositoryKey: row!.repositoryKey,
      number: row!.number,
      sourceId: row!.sourceId,
    });

    expect(result.destination.case).toBe("pullRequestId");

    await grant([]);

    const revoked = await eventually(
      () => api.getComputers({}),
      (r) => !r.peers.some((p) => p.nodeId === home.nodeId),
      15_000,
    );

    expect(revoked.peers.some((p) => p.nodeId === home.nodeId)).toBe(false);
    expect(await prErrorCode(page(first.nextCursor))).toBe(Code.FailedPrecondition);
    expect((await page()).items).toEqual([]);
  } finally {
    session.close();
    await Promise.allSettled([origin.close(), relay.close(), home.close()]);
  }
}, 60_000);

test("shared project filters resolve the canonical ID at its home even when the caller has no local mapping", async () => {
  const a = await desktop(projectPrFixture([1, 2]));
  const b = await desktop(projectPrFixture([1, 2]));
  const session = new ModuleListSession();

  try {
    await Promise.all([connectGitHub(a.gateway, a.fixture), connectGitHub(b.gateway, b.fixture)]);
    const pa = await prWorkspace(a.gateway, "/repo/shared-a");
    const pb = await prWorkspace(b.gateway, "/repo/shared-b");
    await pair(a, b, true);
    const canonical = [pa.projectId, pb.projectId].sort()[0]!;
    const [client, local, home, remote] = pa.projectId === canonical ? [a, pa, b, pb] : [b, pb, a, pa];
    const api = client.gateway.api;
    const remoteApi = home.gateway.api;

    const mapping = (desktop: Desktop) =>
      desktop.links.store.query<{ local_id: string }>(
        "SELECT local_id FROM config_items WHERE owner_user_id=$1 AND kind='project' AND global_id=$2 AND unsupported=''",
        [desktop.gateway.userId, canonical],
      );

    expect(
      await eventually(
        async () =>
          (await mapping(client))[0]?.local_id === local.projectId &&
          (await mapping(home))[0]?.local_id === remote.projectId,
        Boolean,
        15_000,
      ),
    ).toBe(true);

    const signal = new AbortController().signal;

    const from = (origin: Desktop, projectId: string, limit = 30, cursor = "") =>
      listProjectPullRequests(
        session,
        origin.gateway.api,
        origin.gateway.api,
        { projectId, state: "all", query: "", limit, cursor },
        signal,
      );

    for (const [origin, here, elsewhere, shared] of [
      [client, local, home, remote],
      [home, remote, client, local],
    ] as const) {
      const both = await from(origin, here.projectId);
      expect(both.items).toHaveLength(4);
      expect(both.items.filter((row) => row.homeId === "").flatMap((row) => row.workspaces)).toEqual(
        Array(2).fill(expect.objectContaining({ projectId: here.projectId, workspaceId: here.workspaceId })),
      );
      expect(both.items.filter((row) => row.homeId === elsewhere.homeId).flatMap((row) => row.workspaces)).toEqual(
        Array(2).fill(
          expect.objectContaining({
            projectId: here.projectId,
            workspaceId: qualifyId(shared.workspaceId, elsewhere.nodeId),
          }),
        ),
      );
    }

    await client.gateway.runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) =>
          sql`UPDATE config_items SET unsupported='Not materialized' WHERE owner_user_id=${client.gateway.userId}
        AND kind='project' AND global_id=${canonical}`,
      ),
    );
    await home.gateway.runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) =>
          sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES (${canonical},${home.gateway.userId},'Literal collision','literal-collision')`,
      ),
    );

    const qualified = qualifyId(canonical, home.nodeId);
    const visible = await api.listProjectPullRequests({ homeId: home.homeId });
    expect(visible.items[0]?.workspaces[0]?.projectId).toBe(qualified);
    const roundTrip = await api.listProjectPullRequests({ homeId: home.homeId, projectId: qualified });
    expect(roundTrip.items[0]?.workspaces[0]).toMatchObject({
      projectId: qualified,
      workspaceId: qualifyId(remote.workspaceId, home.nodeId),
    });

    const first = await from(home, remote.projectId, 1);
    expect(first.nextCursor).toBeTruthy();
    expect(first.items.map((row) => row.homeId)).toEqual([""]);
    expect(first.homes.find((entry) => entry.homeId === client.homeId)?.state).toBe("ready");
    const next = await from(home, remote.projectId, 1, first.nextCursor);
    expect(next.items.map((row) => row.homeId)).toEqual([""]);
    expect(next.homes.find((entry) => entry.homeId === client.homeId)?.state).toBe("ready");

    await remoteApi.manageComputer({ action: "share_config", nodeId: client.nodeId, enabled: false });
    expect(
      await eventually(
        async () => !(await api.getComputers({})).peers.find((peer) => peer.nodeId === home.nodeId)?.peerShareConfig,
        Boolean,
        15_000,
      ),
    ).toBe(true);
    expect((await api.listProjectPullRequests({ homeId: home.homeId, projectId: qualified })).items).toEqual([]);
  } finally {
    session.close();
    await Promise.allSettled([a.close(), b.close()]);
  }
}, 60_000);

async function configureIssueHome(desktop: Desktop, connector: IssueFixture, suffix: string) {
  const { gateway } = desktop;
  const placement = await prWorkspace(gateway, `/repo/issues-${suffix}`);
  const initial = await connectIssueMcp(gateway, connector);

  const account = (
    await gateway.api.setConnectorAccess({
      accountId: initial.id,
      expectedRevision: initial.revision,
      projectIds: [placement.projectId],
    })
  ).account!;

  await gateway.api.updateProjectSettings({
    projectId: placement.projectId,
    threadSuggestions: { linearAccountId: initial.id, linearProjectId: issueProject },
  });

  return { ...placement, account };
}

test("v2 module filters exclude linked v1 homes and reject explicitly selecting them", async () => {
  const origin = await desktop();

  const native = projectPrFixture([2, 3], undefined, {
    metadata: (number) => ({ reviewDecision: number === 2 ? "APPROVED" : "CHANGES_REQUESTED" }),
  });

  const v2 = await desktop(native);
  const v1 = await desktop(projectPrFixture([9]), [PROJECT_PR_LIST_V2_CAPABILITY, OWNER_ISSUE_LIST_V2_CAPABILITY]);
  const createdAt = "2026-10-23T12:15:00.123Z";
  const issue = { ...linearRow(2), createdAt };
  const v2Linear = linearMcp([issue]);
  const v1Linear = linearMcp([linearRow(9)]);
  const session = new ModuleListSession();
  const api = origin.gateway.api;
  const signal = new AbortController().signal;

  const version = async (signal: AbortSignal) =>
    (await api.getClientCapabilities({}, { signal })).moduleListContractVersion;

  const base = { projectId: "", state: "all", query: "", cursor: "", limit: 30 };

  const prs = (options: Partial<PullRequestFilters> = {}) =>
    listProjectPullRequests(session, api, api, { ...base, ...options }, signal, version);

  const issues = (options: Partial<IssueListFilters> = {}) =>
    listIssues(session, api, api, { ...base, sourceId: "", assignee: "all", ...options }, signal, version);

  try {
    await Promise.all([connectGitHub(v2.gateway, native), connectGitHub(v1.gateway, v1.fixture)]);
    await configureIssueHome(v2, v2Linear, "v2");
    const old = await configureIssueHome(v1, v1Linear, "v1");
    await pair(origin, v2);
    await pair(origin, v1);

    expect((await prs()).items.map(({ number, homeId }) => [number, homeId])).toEqual([
      [9, v1.homeId],
      [3, v2.homeId],
      [2, v2.homeId],
    ]);
    expect((await issues()).items.map(({ key, homeId }) => [key, homeId])).toEqual(
      expect.arrayContaining([
        ["LIN-2", v2.homeId],
        ["LIN-9", v1.homeId],
      ]),
    );

    const filteredPrs = await prs({ reviewStatus: "approved" });
    const filteredIssues = await issues({ provider: "linear" });
    expect(parseObject(JSON.stringify(filteredIssues))).toMatchObject({ items: [{ key: "LIN-2", createdAt }] });
    expect(filteredPrs.items.map(({ number, homeId }) => [number, homeId])).toEqual([[2, v2.homeId]]);
    expect(filteredIssues.items.map(({ key, homeId }) => [key, homeId])).toEqual([["LIN-2", v2.homeId]]);
    expect(filteredIssues.sources.map(({ homeId, source }) => [homeId, source?.provider])).toEqual([
      [v2.homeId, "linear"],
    ]);

    for (const page of [filteredPrs, filteredIssues]) {
      expect(page.homes.find(({ homeId }) => homeId === v2.homeId)?.state).toBe("ready");
      expect(page.homes.find(({ homeId }) => homeId === v1.homeId)).toMatchObject({
        state: "unsupported",
        diagnostics: [{ reason: "filter_unsupported", action: "update_computer" }],
      });
      expect(page.listContractVersion).toBe(2);
      expect(page.availableRepositories).toEqual([projectPrRepository]);
    }

    expect(filteredPrs.capabilities).toEqual({
      involvement: true,
      reviewStatus: true,
      checksStatus: true,
      linkedOnly: true,
      repository: true,
      selectiveRefresh: true,
    });
    expect(filteredIssues.capabilities).toEqual({
      author: true,
      provider: true,
      repository: true,
      selectiveRefresh: true,
    });

    const projectId = qualifyId(old.projectId, v1.nodeId);
    const sourceId = qualifyId(old.account.id, v1.nodeId);

    const httpStatus = (request: Promise<object>) =>
      request.then(
        () => 200,
        (cause) => gatewayFailure(cause).status,
      );

    expect(await httpStatus(prs({ projectId, reviewStatus: "approved" }))).toBe(426);
    expect(await httpStatus(issues({ sourceId, provider: "linear" }))).toBe(426);
    expect(
      await prErrorCode(api.listProjectPullRequests({ homeId: v1.homeId, projectId, reviewStatus: "approved" })),
    ).toBe(Code.Unimplemented);
    expect(await prErrorCode(api.listIssues({ homeId: v1.homeId, sourceId, provider: "linear" }))).toBe(
      Code.Unimplemented,
    );

    const cachedAt = new Date(native.options.now!()).toISOString();
    native.advance(31_000);
    native.browseWith(() => Response.json({}, { status: 429, headers: { "retry-after": "20" } }));
    const retryAt = new Date(native.options.now!() + 20_000).toISOString();
    const limited = await prs({ reviewStatus: "approved", refresh: true });
    expect(limited.items.map(({ number, homeId }) => [number, homeId])).toEqual([[2, v2.homeId]]);
    expect(limited.sources.find(({ homeId }) => homeId === v2.homeId)?.status).toMatchObject({
      stale: true,
      refreshing: false,
      cachedAt,
      retryAt,
      diagnostics: [{ reason: "rate_limited", action: "retry", retryAt }],
    });
  } finally {
    session.close();
    await Promise.allSettled([origin.close(), v2.close(), v1.close(), v2Linear.close(), v1Linear.close()]);
  }
}, 60_000);

test("Issues merge tied rows in both directions and fence remote source and project selectors", async () => {
  const a = await desktop();
  const b = await desktop();
  const sessionA = new ModuleListSession();
  const sessionB = new ModuleListSession();
  const fakeA = linearMcp([linearRow(1), linearRow(3), linearRow(5)]);
  const fakeB = linearMcp([linearRow(2), linearRow(4), linearRow(6)]);
  const signal = new AbortController().signal;

  const page = (from: Desktop, session: ModuleListSession, cursor = "", projectId = "", sourceId = "") =>
    listIssues(
      session,
      from.gateway.api,
      from.gateway.api,
      { projectId, sourceId, cursor, state: "all", assignee: "all", query: "", limit: 2 },
      signal,
    );

  try {
    const local = await configureIssueHome(a, fakeA, "a");
    const remote = await configureIssueHome(b, fakeB, "b");
    await pair(a, b, true);
    expect(await eventually(async () => b.links.reachable().includes(a.nodeId), Boolean, 15_000)).toBe(true);
    expect(a.links.capabilities(b.nodeId)).toContain(OWNER_ISSUE_LIST_CAPABILITY);
    const canonical = [local.projectId, remote.projectId].sort()[0]!;

    // A project mapping can exist before the peer's first configuration batch commits.
    // Applying that batch between pages legitimately invalidates the cursor.
    const mapped = async (from: Desktop, peer: Desktop, projectId: string) => {
      if (from.links.config?.syncing.get(peer.nodeId) !== false) return false;

      const [row] = await from.links.store.query<{ local_id: string }>(
        "SELECT local_id FROM config_items WHERE owner_user_id=$1 AND kind='project' AND global_id=$2 AND unsupported=''",
        [from.gateway.userId, canonical],
      );

      return row?.local_id === projectId;
    };

    expect(
      await eventually(
        async () => (await mapped(a, b, local.projectId)) && (await mapped(b, a, remote.projectId)),
        Boolean,
        15_000,
      ),
    ).toBe(true);

    for (const [from, to, session, project, localRows, remoteRows] of [
      [a, b, sessionA, local.projectId, [1, 3, 5], [2, 4, 6]],
      [b, a, sessionB, remote.projectId, [2, 4, 6], [1, 3, 5]],
    ] as const) {
      const first = await page(from, session, "", project);
      const second = await page(from, session, first.nextCursor, project);
      const repeated = await page(from, session, first.nextCursor, project);
      expect(repeated).toEqual(second);
      const third = await page(from, session, second.nextCursor, project);
      expect(third.nextCursor).toBe("");
      expect([first, second, third].flatMap((response) => response.items.map((row) => [row.key, row.homeId]))).toEqual([
        ...localRows.map((key) => [`LIN-${key}`, ""]),
        ...remoteRows.map((key) => [`LIN-${key}`, to.homeId]),
      ]);
      expect(third.items.flatMap((row) => row.workspaces.map((match) => match.workspace?.projectId))).toEqual([
        project,
        project,
      ]);
    }

    const projectId = qualifyId(remote.projectId, b.nodeId);
    const sourceId = qualifyId(remote.account.id, b.nodeId);
    const remoteIssue = () => a.gateway.api.listIssues({ homeId: b.homeId, projectId, sourceId, includeThreads: true });
    const row = (await remoteIssue()).items[0]!;
    const started = (await a.gateway.api.createThread(issueStart(row))).thread!;
    expect(started.workspaceId).toBe(qualifyId(remote.workspaceId, b.nodeId));
    expect((await remoteIssue()).items[0]?.threadHistory?.threads.map((thread) => thread.threadId)).toEqual([
      started.id,
    ]);
    const before = fakeA.calls.length;
    expect((await page(a, sessionA, "", projectId, sourceId)).items.map((row) => row.key)).toEqual(["LIN-2", "LIN-4"]);
    const remoteCalls = fakeB.calls.length;
    expect((await page(a, sessionA, "", "", qualifyId(crypto.randomUUID(), b.nodeId))).sources).toEqual([]);
    expect(fakeA.calls).toHaveLength(before);
    expect(fakeB.calls).toHaveLength(remoteCalls);
    expect(await prErrorCode(page(a, sessionA, "", qualifyId(crypto.randomUUID(), b.nodeId)))).toBe(Code.NotFound);
    expect(
      await prErrorCode(a.gateway.api.listIssues({ homeId: qualifyId(crypto.randomUUID(), b.nodeId), sourceId })),
    ).toBe(Code.InvalidArgument);
    expect(await prErrorCode(a.gateway.api.listIssues({ homeId: b.homeId, sourceId: remote.account.id }))).toBe(
      Code.InvalidArgument,
    );

    const waitForRemoteGrant = async (expected: "granted" | "revoked") => {
      const applied = await eventually(
        async () => {
          const { accounts } = await a.gateway.api.listConnectors({});
          const account = accounts.find((row) => row.id === remote.account.id);

          if (!account || account.allProjects) return false;

          return expected === "granted"
            ? account.projectIds.includes(local.projectId)
            : account.projectIds.length === 0;
        },
        Boolean,
        15_000,
      );

      expect(applied, `Expected the remote connector grant to be ${expected} on A`).toBe(true);
    };

    await waitForRemoteGrant("granted");
    const revoked = await page(a, sessionA, "", local.projectId);
    expect(revoked.nextCursor).not.toBe("");
    const remoteAccount = (await b.gateway.api.listConnectors({})).accounts.find((row) => row.id === remote.account.id);
    await b.gateway.api.setConnectorAccess({
      accountId: remote.account.id,
      expectedRevision: remoteAccount!.revision,
      allProjects: false,
    });
    expect(await prErrorCode(page(a, sessionA, revoked.nextCursor, local.projectId))).toBe(Code.FailedPrecondition);

    // B rejects its old cursor immediately. Applying the same revocation on A changes
    // the local Issues scope, so let it commit before taking the snapshot for disconnect.
    await waitForRemoteGrant("revoked");
    const beforeOffline = await page(a, sessionA);
    expect(beforeOffline.nextCursor).not.toBe("");
    await b.gateway.api.updateNetworkAccess({ action: "set_enabled", enabled: false });
    await b.links.close();
    expect(
      await eventually(
        async () =>
          (await a.gateway.api.getComputers({})).peers.find((peer) => peer.nodeId === b.nodeId)?.status !== "connected",
        Boolean,
        15_000,
      ),
    ).toBe(true);
    expect(await prErrorCode(page(a, sessionA, beforeOffline.nextCursor))).toBe(Code.FailedPrecondition);
  } finally {
    sessionA.close();
    sessionB.close();
    await Promise.allSettled([a.close(), b.close(), fakeA.close(), fakeB.close()]);
  }
}, 60_000);

test("a slow Issues source leaves the linked home ready with a partial result", async () => {
  const client = await desktop();
  const home = await desktop();
  const session = new ModuleListSession();
  const release = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();

  const provider = issueMcp(
    () => [linearTool],
    () => ({ issues: [], hasNextPage: false }),
    async () => {
      entered.resolve();
      await release.promise;

      return undefined;
    },
  );

  try {
    await connectIssueMcp(home.gateway, provider);
    await pair(client, home);
    const api = client.gateway.api;

    const pending = listIssues(
      session,
      api,
      api,
      {
        projectId: "",
        sourceId: "",
        state: "all",
        assignee: "all",
        query: "",
        limit: 30,
        cursor: "",
      },
      new AbortController().signal,
    );

    await Promise.race([entered.promise, pending]);
    const page = await pending;

    expect(page.homes.find(({ homeId }) => homeId === home.homeId)?.state).toBe("ready");
    expect(page.sources.find(({ homeId }) => homeId === home.homeId)?.status?.state).toBe("partial");
  } finally {
    release.resolve();
    session.close();
    await Promise.allSettled([client.close(), home.close(), provider.close()]);
  }
}, 25_000);

test("the BFF keeps a linked computer's action address only as the canonical GitHub page for its action", async () => {
  const client = await desktop();
  const home = await desktop();
  const session = new ModuleListSession();
  const provider = linearMcp([linearRow(1)]);
  const install = "https://github.com/apps/canopy/installations/new";

  const addresses = [
    ["install_app", install],
    ["install_app", "https://evil.example/apps/canopy/installations/new"],
    ["open_repository", install],
    ["manage_installation", "https://github.com/settings/installations/12?next=https://evil.example"],
    ["reconnect_connector", "https://github.com/owner/repo"],
  ] as const;

  try {
    await connectIssueMcp(home.gateway, provider);
    await pair(client, home);
    const api = client.gateway.api;

    // A linked computer's answer is not trusted: it can carry any address.
    const peer: Pick<typeof api, "listIssues"> = {
      listIssues: async (request, options) => {
        const response = await api.listIssues(request, options);

        if (request.homeId)
          for (const { status } of response.sources)
            status?.diagnostics.push(
              ...addresses.map(([action, actionUrl]) =>
                create(moduleLists.ModuleSourceDiagnosticSchema, {
                  reason: "repository_not_installed",
                  action,
                  actionUrl,
                }),
              ),
            );

        return response;
      },
    };

    const filters = { projectId: "", sourceId: "", state: "all", assignee: "all", query: "", limit: 30, cursor: "" };
    const page = await listIssues(session, peer, api, filters, new AbortController().signal);
    const remote = page.sources.find(({ homeId }) => homeId === home.homeId)?.status?.diagnostics ?? [];

    expect(remote.slice(-addresses.length).map(({ action, actionUrl }) => [action, actionUrl])).toEqual([
      ["install_app", install],
      ["install_app", ""],
      ["open_repository", ""],
      ["manage_installation", ""],
      ["reconnect_connector", ""],
    ]);
  } finally {
    session.close();
    await Promise.allSettled([client.close(), home.close(), provider.close()]);
  }
}, 30_000);
