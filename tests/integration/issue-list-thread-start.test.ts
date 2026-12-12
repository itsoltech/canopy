import { expect, test } from "bun:test";
import { GatewayStore } from "@canopy/gateway/store";
import { SqlClient } from "effect/sql";
import { connectGitHub, githubPrFixture } from "./support/github-pr.ts";
import { Code } from "@connectrpc/connect";
import { eventually } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { prErrorCode } from "./support/github-project-prs.ts";
import { connectIssueMcp, issueProject, issueStart, linearMcp, linearRow } from "./support/owner-issues.ts";

test("a listed issue can start a thread through its source and current workspace grant", async () => {
  const github = githubPrFixture();
  const gw = await startScriptedSqliteTestGateway({ github: github.options });
  const fake = linearMcp([linearRow(1)]);

  try {
    const { api, workerId } = gw;
    const projectId = (await api.createProject({ name: "Issue project" })).project!.id;
    const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo/issues" })).workspace!.id;
    const initial = await connectIssueMcp(gw, fake);

    const granted = (
      await api.setConnectorAccess({
        accountId: initial.id,
        expectedRevision: initial.revision,
        projectIds: [projectId],
      })
    ).account!;

    await api.updateProjectSettings({
      projectId,
      threadSuggestions: { linearAccountId: initial.id, linearProjectId: issueProject },
    });

    const page = await api.listIssues({ projectId });
    const [row] = page.items;
    const [match] = row!.workspaces;
    expect(match).toMatchObject({
      workspace: { projectId, workspaceId },
      sourceId: initial.id,
      reason: "linear_project",
    });
    const request = () => issueStart(row!);

    const history = async () =>
      (await api.listIssues({ sourceId: initial.id, includeThreads: true })).items[0]!.threadHistory!.threads;

    expect(row!.threadHistory).toBeUndefined();
    const plain = (await api.createThread({ ...request(), initialMessage: row!.url, initialMentions: [] })).thread!.id;
    expect(await history()).toEqual([]);
    const start = request();
    const started = await api.createThread(start);
    const threadId = started.thread!.id;
    expect((await api.createThread(start)).thread?.id).toBe(threadId);
    expect(started.thread?.workspaceId).toBe(workspaceId);

    const delivered = await eventually(
      async () => [...gw.worker.started.values()].find((input) => input.mentions[0]?.source === initial.id),
      Boolean,
    );

    expect(delivered?.text).toContain(row!.url);
    expect(delivered?.mentions[0]?.issue).toEqual(start.initialMentions[0]?.issue);
    const search = await api.searchIssues({ scope: { workspaceId }, query: "LIN-1" });
    expect(search.issues[0]).toMatchObject({ key: row!.key, url: row!.url, accountId: initial.id });

    expect((await history()).map((thread) => thread.threadId)).toEqual([threadId]);

    const message = {
      text: start.initialMessage,
      mentions: start.initialMentions,
      clientRequestId: crypto.randomUUID(),
    };

    const sent = (await api.sendMessage({ threadId: plain, ...message })).turn!;

    const completed = await eventually(
      () => gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(plain, [sent.id]))),
      (turns) => turns[0]?.status === "completed",
    );

    expect(completed[0]?.status).toBe("completed");
    await api.sendMessage({ threadId, ...message, clientRequestId: crypto.randomUUID() });
    const accountId = await connectGitHub(gw, github);
    await api.setGitHubRepositoryAccount({ repositoryName: "itsoltech/canopy", accountId });
    const linked = await api.linkThreadPullRequest({ threadId, url: "https://github.com/itsoltech/canopy/pull/42" });
    const ref = linked.links[0]!.summary!.ref!;
    await api.setThreadArchived({ threadId: plain, archived: true });
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO checkout_heads(workspace_id,branch) VALUES(${workspaceId},'fix/issue')`,
      ),
    );
    const threads = await history();
    expect(threads[0]?.branch).toBe("fix/issue");
    expect(threads.map((thread) => thread.threadId)).toEqual([threadId, plain]);
    expect(threads[1]).toMatchObject({ status: "archived", pullRequests: [] });
    expect(threads[0]!.pullRequests[0]?.summary).toMatchObject({ ref, checksState: "failure", checksCount: 16 });
    await api.unlinkThreadPullRequest({ threadId, pullRequestId: ref.id, expectedRevision: linked.revision });
    expect((await history())[0]?.pullRequests).toEqual([]);
    await api.linkThreadPullRequest({
      threadId,
      url: "https://github.com/itsoltech/canopy/pull/43",
      expectedRevision: (await api.listThreadPullRequests({ threadId })).revision,
    });
    expect((await history())[0]?.pullRequests[0]?.summary?.state).toBe("merged");
    await api.disconnectGitHubAccount({ accountId });
    expect((await history())[0]?.pullRequests).toEqual([]);
    await api.deleteThread({ threadId: plain });
    expect((await history()).map((thread) => thread.threadId)).toEqual([threadId]);
    await api.setConnectorAccess({ accountId: initial.id, expectedRevision: granted.revision, allProjects: false });
    expect(await history()).toEqual([]);
    expect((await api.listIssues({ sourceId: initial.id })).items[0]?.workspaces).toEqual([]);
    expect(await prErrorCode(api.createThread(request()))).toBe(Code.InvalidArgument);
    expect((await api.searchIssues({ scope: { workspaceId }, query: "LIN-1" })).issues).toEqual([]);

    const { user } = await api.getSettings({});
    await api.updateUserSettings({ expectedVersion: user!.version, modules: { enabled: ["bots"] } });
    expect(await prErrorCode(api.createThread(request()))).toBe(Code.FailedPrecondition);
    expect(await prErrorCode(api.searchIssues({ scope: { workspaceId }, query: "LIN-1" }))).toBe(
      Code.FailedPrecondition,
    );
    expect((await api.listIssues({ sourceId: initial.id })).items.map((item) => item.key)).toEqual(["LIN-1"]);
  } finally {
    await gw.close();
    await fake.close();
    await github.close();
  }
}, 30_000);
