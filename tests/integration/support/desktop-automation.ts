import { expect } from "bun:test";
import { AgentTool } from "@canopy/contracts";
import {
  DESKTOP_LOCKED_USE_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
  REMOTE_DESKTOP_MCP_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway, type ScriptedWorker, type TestGateway } from "./gateway.ts";

export function automationCommands(worker: ScriptedWorker) {
  return worker.commands.flatMap((c) => (c.case === "runAgentTool" ? [c.value] : []));
}

export async function desktopRevision(gw: ScriptedTestGateway, workerId = gw.workerId) {
  const worker = (await gw.api.getOverview({})).workers.find((w) => w.id === workerId)!;

  return worker.agentTools.find((tool) => tool.tool?.tool === AgentTool.DESKTOP)!.desktopGrantRevision;
}

/** Before native tools, an approval covered the fixed background commands only. */
export async function seedLegacyDesktopRule(gw: ScriptedTestGateway, botId: string, workerId: string, key: string) {
  await gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql`INSERT INTO bot_approval_rules(id,bot_id,owner_user_id,kind,target_id,tool_name,label,source)
        VALUES(${Bun.randomUUIDv7()},${botId},${gw.userId},'desktop',${workerId},${key},'using the desktop on Office Mac','approval_card')`,
    ),
  );
  const { rules } = await gw.api.listBotApprovalRules({ botId });
  expect(rules.some((rule) => rule.kind === "desktop" && rule.targetId === workerId)).toBe(false);
}

export async function addDesktop(gw: ScriptedTestGateway, version: "legacy" | "mcp") {
  const { workerId, credential } = await gw.addWorker("Office Mac");
  const capabilities = ["agent_tools_v1", "remote_desktop_v1"];

  if (version === "mcp")
    capabilities.push(
      REMOTE_DESKTOP_MCP_CAPABILITY,
      DESKTOP_LOCKED_USE_CAPABILITY,
      LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
    );
  const mac = await gw.connect(workerId, credential, "darwin", { hello: { capabilities } });

  await reportDesktop(gw, mac, workerId, true);

  return { workerId, mac };
}

async function reportDesktop(gw: ScriptedTestGateway, worker: ScriptedWorker, workerId: string, screenshot: boolean) {
  worker.link.send({
    case: "agentToolsReport",
    value: { tools: [{ tool: AgentTool.DESKTOP, installed: true, ready: true, version: "1.3.1", screenshot }] },
  });
  expect(
    await eventually(
      async () =>
        (await gw.api.getOverview({})).workers
          .find((w) => w.id === workerId)
          ?.agentTools.some(
            (info) => info.tool?.tool === AgentTool.DESKTOP && info.tool.ready && info.tool.screenshot === screenshot,
          ),
      Boolean,
    ),
  ).toBe(true);
}

export async function enableDesktop(gw: ScriptedTestGateway, screenshot = false) {
  await reportDesktop(gw, gw.worker, gw.workerId, screenshot);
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
