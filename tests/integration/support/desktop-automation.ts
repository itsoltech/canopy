import { expect } from "bun:test";
import { AgentTool } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway, type TestGateway } from "./gateway.ts";

export async function enableDesktop(gw: ScriptedTestGateway) {
  gw.worker.link.send({
    case: "agentToolsReport",
    value: { tools: [{ tool: AgentTool.DESKTOP, installed: true, ready: true, version: "1.3.1" }] },
  });
  expect(
    await eventually(
      async () =>
        (await gw.api.getOverview({})).workers
          .find((w) => w.id === gw.workerId)
          ?.agentTools.some((info) => info.tool?.tool === AgentTool.DESKTOP && info.tool.ready),
      Boolean,
    ),
  ).toBe(true);
  await gw.api.setAgentToolEnabled({ workerId: gw.workerId, tool: AgentTool.DESKTOP, enabled: true });
}

export function desktopAction(
  gw: TestGateway,
  scope: { threadId: string; turnId: string },
  name: string,
  id: string,
  input: Record<string, string | number | boolean>,
) {
  return gw.worker.callTool({
    ...scope,
    ...(name === "desktop_request_elevated_input" && { callId: id }),
    tool: "authorize_local_automation",
    args: {
      tool: AgentTool.DESKTOP,
      name,
      arguments: JSON.stringify(input),
      ...(name !== "desktop_request_elevated_input" && id && { elevationId: id }),
    },
    expiresAt: new Date(Date.now() + 15_000),
  });
}

export async function desktopSideThread(
  gw: ScriptedTestGateway,
  parent: { threadId: string; turnId: string },
  worker = gw.worker,
  notify = false,
) {
  const spawn = await worker.callTool({
    ...parent,
    tool: "spawn_thread",
    args: { title: "Desktop", prompt: "Inspect the window", notify },
  });

  expect(spawn.isError).toBe(false);

  const [scope] = await eventually(
    () =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql<{ threadId: string; turnId: string }>`
        SELECT t.id AS "threadId", u.id AS "turnId"
        FROM threads t JOIN turns u ON u.thread_id=t.id
        WHERE t.parent_thread_id=${parent.threadId} AND t.interaction_route='parent' AND u.status='running'`,
        ),
      ),
    (rows) => rows.length === 1,
  );

  if (!scope) throw new Error("The agent’s side thread did not start");

  return scope;
}
