import { expect, test } from "bun:test";
import { PermissionMode, Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { SqlClient } from "effect/sql";
import { fakeConnector } from "./support/connector.ts";
import { eventually, startTestGateway } from "./support/gateway.ts";

test.skipIf(!dockerAvailable)(
  "report-only advisor turns can read through the bus and connectors without scheduling work or dispatching writes",
  async () => {
    const gw = await startTestGateway();
    const connector = fakeConnector();

    try {
      gw.worker.holdTurns = true;
      const projectId = (await gw.api.createProject({ name: "Advisor report tools" })).project!.id;

      const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" }))
        .workspace!.id;

      const account = (
        await gw.api.saveConnectorAccount({
          connectorType: "custom",
          name: "Report connector",
          url: connector.url,
          authKind: "headers",
          token: connector.secret,
        })
      ).account!;

      await gw.api.setConnectorAccess({
        accountId: account.id,
        expectedRevision: account.revision,
        projectIds: [projectId],
      });
      const { tools } = await gw.api.testConnector({ accountId: account.id });
      const read = tools.find((tool) => tool.remoteName === "read_marker")!;
      const write = tools.find((tool) => tool.remoteName === "write_marker")!;

      const threadId = (
        await gw.api.createThread({
          projectId,
          workspaceId,
          provider: Provider.CODEX,
          permissionMode: PermissionMode.FULL_AUTO,
        })
      ).thread!.id;

      const turnId = (await gw.api.sendMessage({ threadId, text: "Inspect earlier work" })).turn!.id;

      await eventually(
        () => gw.api.getThread({ threadId }),
        (result) => result.thread?.status === "running",
      );
      const scope = { threadId, turnId };

      const connectorCall = (tool: string) =>
        gw.worker.callTool({ ...scope, connectorAccountId: account.id, tool, args: { marker: "Permission check" } });

      expect((await connectorCall(write.name)).isError).toBe(false);
      const callsBeforeReport = connector.calls.length;
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE turns SET trigger='advisor_review', hops=1, author_user_id=NULL,
            input=input||'{"advisorReportOnly":true}'::jsonb WHERE id=${turnId}::uuid`,
        ),
      );

      const scheduled = await gw.worker.callTool({
        ...scope,
        tool: "schedule_wakeup",
        args: { prompt: "Perform the edits" },
      });

      expect(scheduled).toMatchObject({ isError: true, content: expect.stringContaining("can only report findings") });
      expect((await gw.api.listSchedules({ threadId })).schedules).toEqual([]);
      expect(await gw.worker.callTool({ ...scope, tool: "list_schedules", args: {} })).toMatchObject({
        isError: false,
        content: '{"schedules":[]}',
      });
      expect((await connectorCall(write.name)).isError).toBe(true);
      expect((await connectorCall(read.name)).isError).toBe(false);
      expect(connector.calls.slice(callsBeforeReport).map(({ name }) => name)).toEqual(["read_marker"]);
    } finally {
      await connector.close();
      await gw.close();
    }
  },
  45_000,
);
