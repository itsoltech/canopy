import { expect, test } from "bun:test";
import { AgentTool } from "@canopy/contracts";
import { workerTool } from "@canopy/domain/agent-tool-settings";
import { AGENT_TOOL_UPDATES_CAPABILITY } from "@canopy/domain/release/protocol";
import { cliInstallRequest, cliProductGroups, cliUpdateCount, cliUpdateRows } from "@canopy/domain/release/cli-updates";
import { isPreviewReady } from "@canopy/domain/release/agent-tools";
import { eventually, failure } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

test("CLI checks and bulk updates use the checked npm release of each managed automation tool", async () => {
  const versions = new Map([
    ["/browser", "0.44.0"],
    ["/desktop", "1.3.2"],
    ["/device", "0.22.0"],
  ]);

  const registry = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const latest = versions.get(new URL(request.url).pathname) ?? "1.0.0";

      return latest ? Response.json({ latest, version: latest }) : new Response("", { status: 503 });
    },
  });

  const url = registry.url.href;

  try {
    const gateway = await startScriptedSqliteTestGateway({
      worker: { hello: { capabilities: ["agent_tools_v1", "cli_install", AGENT_TOOL_UPDATES_CAPABILITY] } },
      cliLatest: {
        allowHttpForTests: true,
        sources: {
          claude: url,
          codex: url,
          grok: url,
          antigravity: url,
          "agent-browser": url + "browser",
          "agent-desktop": url + "desktop",
          "agent-device": url + "device",
        },
      },
    });

    try {
      await checkUpdates(gateway, versions);
    } finally {
      await gateway.close();
    }
  } finally {
    await registry.stop(true);
  }
}, 30_000);

async function checkUpdates(
  gateway: Awaited<ReturnType<typeof startScriptedSqliteTestGateway>>,
  versions: Map<string, string>,
) {
  const { worker, workerId, api } = gateway;
  const view = async () => (await api.getOverview({})).workers.find((item) => item.id === workerId)!;

  const info = (tool: AgentTool, version: string, managed = true) => ({
    tool,
    version,
    activeVersion: version,
    managed,
    installed: true,
    ready: tool !== AgentTool.DEVICE,
    installable: true,
  });

  const browser = info(AgentTool.BROWSER, "0.43.0");

  const desktop = {
    ...info(AgentTool.DESKTOP, "1.3.1"),
    install: { installId: "previous", state: "failed", targetVersion: "1.3.2", error: "Update failed" },
  };

  const device = info(AgentTool.DEVICE, "0.21.37");
  worker.handlers.set("probeAgentTools", (_command, reply) =>
    reply(true, { agentTools: { tools: [browser, desktop, device] } }),
  );
  versions.set("/browser", "0.43.0");
  await api.refreshAgentTools({ workerId });
  expect((await view()).agentTools.map((item) => item.latest?.version)).toEqual(["0.43.0", "1.3.2", "0.22.0"]);

  versions.set("/browser", "0.44.0");
  await api.checkCliUpdates({});
  const disabled = await view();
  expect(cliUpdateCount(disabled)).toBe(0);
  expect(cliUpdateRows([disabled])).toEqual([]);
  const settings = workerTool(disabled, AgentTool.DESKTOP);
  expect(settings?.tool?.version).toBe("1.3.1");
  expect(settings?.action).toBe("");
  expect(settings?.latest).toBeUndefined();
  expect(settings?.tool?.install).toBeUndefined();

  for (const tool of [AgentTool.BROWSER, AgentTool.DESKTOP, AgentTool.DEVICE])
    await api.setAgentToolEnabled({ workerId, tool, enabled: true });

  const current = await view();
  expect(workerTool(current, AgentTool.DESKTOP)?.tool?.install?.error).toBe("Update failed");
  expect(cliUpdateCount(current)).toBe(3);
  const rows = cliUpdateRows([current]);
  const targets = cliProductGroups(rows).flatMap((group) => group.targets);
  expect(targets.map((row) => row.label)).toEqual(["Agent Browser", "Agent Desktop", "Agent Device"]);

  await api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, enabled: false });
  const partial = await view();
  expect(cliUpdateRows([partial]).map((row) => row.label)).toEqual(["Agent Browser", "Agent Device"]);
  expect(cliInstallRequest(partial, targets[1]!.item)).toBeUndefined();
  expect(cliInstallRequest(partial, targets[1]!.item, true)).toBeUndefined();
  await api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, enabled: true });

  for (const { worker, item } of targets) {
    const request = cliInstallRequest(worker, item, true);

    if (!request || !("tool" in request)) throw new Error("Missing automation update request");
    await api.installAgentTool(request);
  }

  const installs = () => worker.commands.filter((c) => c.case === "installAgentTool").map((c) => c.value);
  expect(installs()).toMatchObject([
    { tool: AgentTool.BROWSER, version: "0.44.0", installRuntime: true, upgradeOnly: true },
    { tool: AgentTool.DESKTOP, version: "1.3.2", installRuntime: false, upgradeOnly: true },
    { tool: AgentTool.DEVICE, version: "0.22.0", installRuntime: false, upgradeOnly: true },
  ]);
  expect((await view()).agentTools.map((item) => item.enabled)).toEqual([true, true, true]);

  versions.set("/browser", "");
  versions.set("/desktop", "1.4.0-beta.1");
  versions.set("/device", "0.20.0");
  await api.checkCliUpdates({ workerId });
  const failed = await view();
  expect(cliUpdateCount(failed)).toBe(0);
  expect(failed.agentTools[0]?.latest?.version).toBe("0.44.0");
  expect(failed.agentTools[0]?.latest?.error).toContain("503");
  expect(failed.agentTools[1]?.latest?.error).toContain("stable release");
  const update = (tool: AgentTool, version: string) => api.installAgentTool({ workerId, tool, version });
  expect(await failure(update(AgentTool.BROWSER, "0.44.0"))).toContain("Check for updates");
  expect(await failure(update(AgentTool.DEVICE, "0.20.0"))).toContain("Check for updates");

  for (const tool of [AgentTool.BROWSER, AgentTool.DESKTOP, AgentTool.DEVICE])
    await api.setAgentToolEnabled({ workerId, tool, enabled: false });

  expect(cliUpdateRows([await view()])).toEqual([]);
  const upgraded = info(AgentTool.DEVICE, "0.22.0");
  worker.link.send({
    case: "agentToolsReport",
    value: { tools: [info(AgentTool.BROWSER, "0.43.0", false), desktop, upgraded] },
  });
  const after = await eventually(view, (w) => w.agentTools[2]?.tool?.version === "0.22.0");
  expect(after.agentTools[2]?.tool?.version).toBe("0.22.0");
  expect(isPreviewReady(after.agentTools[2]?.tool)).toBe(true);
  expect(after.agentTools[0]?.latest).toBeUndefined();
  versions.set("/browser", "0.44.0");
  versions.set("/device", "0.22.0");
  await api.checkCliUpdates({ workerId });
  expect(await failure(update(AgentTool.BROWSER, "0.44.0"))).toContain("Check for updates");
  expect(await failure(update(AgentTool.DEVICE, "0.22.0"))).toContain("Check for updates");

  await api.setAgentToolEnabled({ workerId, tool: AgentTool.DEVICE, enabled: true });
  expect(await gateway.core.agentTools.readyTools(workerId)).toEqual([AgentTool.DEVICE]);
  expect(installs()).toHaveLength(3);
}
