import { expect, test } from "bun:test";
import { Code } from "@connectrpc/connect";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { prErrorCode } from "./support/github-project-prs.ts";
import { connectIssueMcp, issueProject, linearMcp, linearRow } from "./support/owner-issues.ts";

test("workflow samples read only the granted tracker project and stop reading when access is revoked", async () => {
  const gw = await startScriptedSqliteTestGateway();

  const rows = Array.from({ length: 21 }, (_, i) => ({
    ...linearRow(i + 1, "started", "Sam", new Date(Date.UTC(2026, 10, 4, 0, i)).toISOString()),
    priority: 2,
  }));

  const fake = linearMcp([
    ...rows,
    { ...linearRow(99, "started", "Other", "2026-11-05T00:00:00Z"), projectId: crypto.randomUUID() },
  ]);

  try {
    const { api, workerId } = gw;
    const projectId = (await api.createProject({ name: "Samples" })).project!.id;
    await api.createWorkspace({ projectId, workerId, rootPath: "/repo/examples" });
    const account = await connectIssueMcp(gw, fake);

    const grant = (
      await api.setConnectorAccess({
        accountId: account.id,
        expectedRevision: account.revision,
        projectIds: [projectId],
      })
    ).account!;

    await api.updateProjectSettings({
      projectId,
      threadSuggestions: { linearAccountId: account.id, linearProjectId: issueProject },
    });

    const triggerJson = JSON.stringify({ kind: "issue", event: "priorityChanged", projectId, provider: "linear" });
    const load = () => api.listAutomationSamples({ triggerJson });
    const { eventsJson } = await load();
    expect(eventsJson).toHaveLength(20);
    expect(JSON.parse(eventsJson[0]!)).toMatchObject({
      provider: "linear",
      event: "priorityChanged",
      key: "LIN-21",
      title: "Issue 21",
      status: "Custom workflow",
      assignee: "Sam",
      priority: "High",
    });
    expect(JSON.parse(eventsJson[19]!)).toMatchObject({ key: "LIN-2" });
    expect(eventsJson.join("")).not.toContain("sourceKey");

    await api.setConnectorAccess({ accountId: account.id, expectedRevision: grant.revision, allProjects: false });
    const calls = fake.calls.length;
    expect(await prErrorCode(load())).toBe(Code.InvalidArgument);
    expect(fake.calls).toHaveLength(calls);
  } finally {
    await gw.close();
    await fake.close();
  }
}, 30_000);
