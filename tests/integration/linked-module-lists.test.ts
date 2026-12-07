import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import {
  MODULE_LIST_HOME,
  OWNER_ISSUE_LIST_CAPABILITY,
  PROJECT_PR_LIST_CAPABILITY,
  qualifyId,
} from "@canopy/domain/computers";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { startComputerLinks } from "../../apps/gateway/src/core/computer-links.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { listProjectPullRequests } from "../../apps/web/src/lib/server/github-project-prs.ts";
import { listIssues } from "../../apps/web/src/lib/server/issue-list.ts";
import { ModuleListSession } from "../../apps/web/src/lib/server/module-list-session.ts";
import { eventually } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import {
  connectIssueMcp,
  issueMcp,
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

async function desktop(numbers: number[], legacy = false) {
  const fixture = projectPrFixture(numbers);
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

    if (legacy) {
      const current = links.hello.bind(links);
      links.hello = () => {
        const hello = current();
        hello.capabilities = hello.capabilities.filter((value) => value !== PROJECT_PR_LIST_CAPABILITY);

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
  const a = await desktop(localNumbers);
  const b = await desktop([2, 3, 4, 6]);
  const legacy = await desktop([], true);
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
    expect((await page()).items[0]?.number).toBe(7);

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
  const origin = await desktop([]);
  const relay = await desktop([]);
  const home = await desktop([1, 2]);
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
  const a = await desktop([1, 2]);
  const b = await desktop([1, 2]);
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

test("Issues merge tied rows in both directions and fence remote source and project selectors", async () => {
  const a = await desktop([]);
  const b = await desktop([]);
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
    expect(
      await eventually(
        async () => {
          const maps = await Promise.all(
            [a, b].map(({ links, gateway }) =>
              links.store.query(
                "SELECT local_id FROM config_items WHERE owner_user_id=$1 AND kind='project' AND global_id=$2 AND unsupported=''",
                [gateway.userId, canonical],
              ),
            ),
          );

          return maps.every((rows) => rows.length === 1);
        },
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

    const revoked = await page(a, sessionA, "", local.projectId);
    const remoteAccount = (await b.gateway.api.listConnectors({})).accounts.find((row) => row.id === remote.account.id);
    await b.gateway.api.setConnectorAccess({
      accountId: remote.account.id,
      expectedRevision: remoteAccount!.revision,
      allProjects: false,
    });
    expect(await prErrorCode(page(a, sessionA, revoked.nextCursor, local.projectId))).toBe(Code.FailedPrecondition);

    const beforeOffline = await page(a, sessionA);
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
  const client = await desktop([]);
  const home = await desktop([]);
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
