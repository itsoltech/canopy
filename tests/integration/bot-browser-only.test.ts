import type { JsonObject } from "@canopy/domain";
import { describe, expect, test } from "bun:test";
import { AgentTool } from "@canopy/contracts";
import { watchPreviewActivity } from "@canopy/client-state/thread-preview-activity";
import {
  BROWSER_ONLY_CAPABILITY,
  AGENT_BROWSER_HANDOFF_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { eventually, failure } from "./support/gateway.ts";

describe("browser-only bot delegation", () => {
  const { suite, add, send, settled } = botsSuite({
    database: "sqlite",
    worker: {
      hello: {
        capabilities: [
          "agent_tools_v1",
          "thread_files_v1",
          "thread_exact_file_path_v1",
          "creative_edit_v1",
          "full_access",
          AGENT_BROWSER_HANDOFF_CAPABILITY,
          BROWSER_ONLY_CAPABILITY,
          LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
        ],
      },
    },
  });

  test("the gateway restricts the delivered catalog and refuses other calls even from an authorized worker", async () => {
    const { gw, currentWorker: worker } = suite;
    worker.holdTurns = true;
    const { workerId } = gw;
    const enabled = [AgentTool.BROWSER, AgentTool.DEVICE, AgentTool.DESKTOP];
    worker.link.send({
      case: "agentToolsReport",
      value: {
        tools: enabled.map((tool) => ({
          tool,
          installed: true,
          ready: true,
          version: tool === AgentTool.BROWSER ? "0.43.0" : tool === AgentTool.DEVICE ? "0.21.37" : "1.3.1",
        })),
      },
    });

    const ready = await eventually(
      async () => (await gw.api.getOverview({})).workers.find((w) => w.id === workerId)?.agentTools.length,
      (n) => n === enabled.length,
    );

    expect(ready).toBe(enabled.length);

    for (const tool of enabled) await gw.api.setAgentToolEnabled({ workerId, tool, enabled: true });
    const bot = await add("Browser delegation", { approvalPolicy: "full_access", threadPermission: "full_auto" });
    suite.model = async (input) =>
      input.messages.at(-1)?.role === "tool"
        ? reply("Delegated")
        : tool("start_thread", {
            project_id: suite.projectId,
            workspace_id: suite.workspaceId,
            worker_id: workerId,
            required_agent_tool: "browser",
            provider: "codex",
            provider_instance: "bots-test",
            model: "gpt-6.1-sol",
            prompt: "Review a booking",
          });
    await send(bot.id, "Review a booking");
    const chat = await settled(bot.id);
    expect(chat.working).toBe(false);
    const start = await eventually(async () => worker.commands.find((c) => c.case === "startTurn"), Boolean);

    if (start?.case !== "startTurn" || !start.value.thread) throw new Error("No browser delegation delivered.");
    expect(start.value.input?.text).toContain("Use Canopy Browser");
    expect(start.value.input?.text).toContain("browser_handoff=true");
    expect(start.value.input?.text).not.toContain("Use Agent Desktop");
    const { turnId, thread } = start.value;
    const { threadId } = thread;
    expect(chat.previewTurns).toMatchObject([{ threadId, turnId }]);

    const render = gw.api.creativeEdit({
      threadId,
      path: "./preview.creative.json",
      actionJson: JSON.stringify({
        kind: "start",
        trusted: true,
        revision: "a".repeat(32),
        rootIdentity: "b".repeat(64),
        recipe: { entry: "./src/index.ts", scale: 1 },
      }),
    });

    expect(await failure(render)).toContain("Browser-only sessions cannot run project code");
    expect(worker.commands.some((command) => command.case === "creativeEdit")).toBe(false);

    const created = worker.commands.find((c) => c.case === "createThread" && c.value.thread?.threadId === threadId);

    for (const spec of [created?.case === "createThread" && created.value.thread, thread])
      expect(spec).toMatchObject({
        browserOnly: true,
        hasDelegatingBot: true,
        localMcpTools: [AgentTool.BROWSER],
        remoteDeviceTools: false,
        connectorTools: [],
        enableWorktreeSwitch: false,
        enableMemory: false,
        projectSecretsConfigured: false,
      });

    const automation = (tool: AgentTool, name: string, args: JsonObject = {}) =>
      worker.callTool({
        threadId,
        turnId,
        tool: "authorize_local_automation",
        expiresAt: new Date(Date.now() + 5000),
        args: { tool, name, arguments: JSON.stringify({ session: threadId, ...args }) },
      });

    const denied = "browser-only";

    for (const call of [
      () => automation(AgentTool.DEVICE, "device_snapshot"),
      () => automation(AgentTool.DESKTOP, "desktop_snapshot"),
      () => automation(AgentTool.BROWSER, "agent_browser_open", { url: "file:///example" }),
      () =>
        automation(AgentTool.BROWSER, "agent_browser_open", { url: "https://example.test", extraArgs: ["--debug"] }),
      () => automation(AgentTool.BROWSER, "agent_browser_snapshot", { session: Bun.randomUUIDv7() }),
      () => worker.callTool({ threadId: threadId.toUpperCase(), turnId, tool: "list_threads", args: {} }),
      () =>
        worker.callTool({
          threadId,
          turnId,
          tool: "message_delegating_bot",
          args: { text: "Review", attachment_paths: ["example.txt"] },
        }),
      () =>
        worker.callTool({
          threadId,
          turnId,
          tool: "ask_user",
          args: { wait: false, questions: [{ kind: "text", question: "Comment?", id: "comment", header: "Comment" }] },
        }),
    ])
      expect(await call()).toMatchObject({ isError: true, content: expect.stringContaining(denied) });
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]);
    const preview = watchPreviewActivity(gw.api, chat.previewTurns[0]!, signal);

    try {
      // The delegated turn is running, but the live watch has no source until an action is admitted.
      expect(await preview.next()).toMatchObject({ done: false, value: undefined });
      const call = await automation(AgentTool.BROWSER, "agent_browser_snapshot");
      expect(call).toMatchObject({
        isError: false,
        content: "allowed",
      });
      expect(await preview.next()).toMatchObject({
        done: false,
        value: { activity: { tool: AgentTool.BROWSER, workerId, turnId } },
      });
      worker.link.send({ case: "localAutomationFinished", value: { callId: call.callId } });
      expect(await preview.next()).toMatchObject({ done: false, value: { settled: true } });
      await preview.return(undefined);

      // Reopening the same private chat between Browser actions requires no new tool call.
      const reopened = watchPreviewActivity(gw.api, chat.previewTurns[0]!, signal);

      try {
        expect(await reopened.next()).toMatchObject({ done: false, value: undefined });
        expect(await reopened.next()).toMatchObject({
          done: false,
          value: { admissionId: call.callId, settled: true, activity: { tool: AgentTool.BROWSER, workerId, turnId } },
        });
        worker.finish(threadId, turnId);
        expect(await reopened.next()).toMatchObject({ done: false, value: undefined });
      } finally {
        await reopened.return(undefined);
      }
    } finally {
      abort.abort();
      await preview.return(undefined);
    }
  }, 15000);
});
