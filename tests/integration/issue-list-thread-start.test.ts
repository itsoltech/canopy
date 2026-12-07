import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { MentionSchema, Provider, ui } from "@canopy/contracts";
import { issueMention, mentionPlaceholder } from "@canopy/domain";
import { Code } from "@connectrpc/connect";
import { eventually } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { prErrorCode } from "./support/github-project-prs.ts";
import { connectIssueMcp, issueProject, linearMcp, linearRow } from "./support/owner-issues.ts";

test("a listed issue can start a thread through its source and current workspace grant", async () => {
  const gw = await startScriptedSqliteTestGateway();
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
    const source = [row!.source, ...row!.otherSources].find((candidate) => candidate?.sourceId === match?.sourceId)!;

    const mention = issueMention(
      create(ui.IssueSearchMatchSchema, {
        accountId: source.accountId,
        provider: source.provider,
        key: row!.key,
        title: row!.title,
        url: row!.url,
        description: row!.description,
        status: row!.status,
        accountLabel: source.label,
      }),
    );

    const text = mentionPlaceholder(mention);

    const request = () => ({
      projectId: match!.workspace!.projectId,
      workspaceId: match!.workspace!.workspaceId,
      provider: Provider.CODEX,
      initialMessage: text,
      initialMentions: [create(MentionSchema, { ...mention, end: text.length })],
      clientRequestId: crypto.randomUUID(),
    });

    const started = await api.createThread(request());
    expect(started.thread?.workspaceId).toBe(workspaceId);

    const delivered = await eventually(
      async () => [...gw.worker.started.values()].find((input) => input.mentions[0]?.source === initial.id),
      Boolean,
    );

    expect(delivered?.text).toContain(row!.url);
    expect(delivered?.mentions[0]?.issue).toEqual(mention.issue);
    const search = await api.searchIssues({ scope: { workspaceId }, query: "LIN-1" });
    expect(search.issues[0]).toMatchObject({ key: row!.key, url: row!.url, accountId: initial.id });

    await api.setConnectorAccess({ accountId: initial.id, expectedRevision: granted.revision, allProjects: false });
    expect((await api.listIssues({})).items[0]?.workspaces).toEqual([]);
    expect(await prErrorCode(api.createThread(request()))).toBe(Code.InvalidArgument);
    expect((await api.searchIssues({ scope: { workspaceId }, query: "LIN-1" })).issues).toEqual([]);

    const { user } = await api.getSettings({});
    await api.updateUserSettings({ expectedVersion: user!.version, modules: { enabled: ["bots"] } });
    expect(await prErrorCode(api.createThread(request()))).toBe(Code.FailedPrecondition);
    expect(await prErrorCode(api.searchIssues({ scope: { workspaceId }, query: "LIN-1" }))).toBe(
      Code.FailedPrecondition,
    );
    expect((await api.listIssues({})).items.map((item) => item.key)).toEqual(["LIN-1"]);
  } finally {
    await gw.close();
    await fake.close();
  }
}, 30_000);
