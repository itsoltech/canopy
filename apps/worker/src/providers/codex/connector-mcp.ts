import { browserBusTools } from "./browser-only.ts";
import { ADVISOR_TOOL_TIMEOUT_MS, advisorEnabled, ASK_ADVISOR } from "../advisor-tool.ts";
import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, type AgentToolCall, type ThreadSpec } from "@canopy/contracts";
import { browserOnlyTools, browserBusCall, isAgentBusTool } from "@canopy/domain";
import { UNCONFIRMED_TURN } from "./turn-start-publication.ts";
import { callCodexShell, shellTurnId } from "./shell-access.ts";
import { threadMemoryTools } from "../memory-tools.ts";
import { SSH_SHELL } from "../ssh-shell-tool.ts";
import { THREAD_SHELL, type ThreadShellSpec } from "../thread-shell-tool.ts";
import { Effect } from "effect";
import { mediaSpecs } from "../../media/index.ts";
import { platformMcp, type PlatformMcp } from "../mcp-bus.ts";
import type { CodexThreadContext } from "./thread-types.ts";
import { CodexThreadError, fail, type Entry } from "./thread-types.ts";
import { connectorSessionCatalog } from "@canopy/domain/connector-session";
import { PLUGIN_PROPOSAL_TOOL } from "@canopy/domain/plugin-proposal";
import type { threadSessions } from "./thread-sessions.ts";
import { automationMcp, automationMcpKey } from "../local-automation.ts";

// The MCP inventory is rebuilt on resume and fork. The active turn determines whether it can return sound.
const recordingTools = mediaSpecs(true).map((tool) => {
  if (tool.name === "media_info") return tool;

  const usage =
    tool.name === "listen_audio"
      ? "When asked to listen, use this tool first. If listening fails, explain why. Only transcribe on request. In code mode, pass each audio block in result.content to audio(block)."
      : "In code mode, forward blocks in result.content with image(block), audio(block) or text(block.text) according to type.";

  const limit = "Audio from earlier calls counts toward the limit. Use short clips and avoid repeating them.";

  return { ...tool, description: `${tool.description} ${limit} ${usage}` };
});

// Codex inherits dynamic tools in forks. Conditional tools use the current platform thread’s MCP catalog.
const sessionTools = (spec?: ThreadSpec) =>
  spec?.browserOnly
    ? (["ask_user", "message_delegating_bot"] as const)
    : spec?.enableAgentBus
      ? [
          "list_agents" as const,
          ...(spec.depth === 0 ? (["start_thread"] as const) : []),
          ...(spec.hasDelegatingBot ? (["message_delegating_bot"] as const) : []),
          ...(spec.enableWorktreeSwitch ? (["switch_worktree"] as const) : []),
          ...(spec.enablePluginProposal ? ([PLUGIN_PROPOSAL_TOOL] as const) : []),
        ]
      : [];

const catalogKey = (spec: ThreadShellSpec) =>
  JSON.stringify([
    connectorSessionCatalog(spec.connectorTools),
    sessionTools(spec),
    spec.enableMemory,
    Boolean(spec.enableThreadShell),
    Boolean(spec.enableSshShell),
    advisorEnabled(spec),
    automationMcpKey(spec),
  ]);

function latestActiveTurn(entry: Entry | undefined) {
  let latest = "";

  if (entry) for (const turn of entry.activeTurns.values()) latest = turn.platformId;

  return latest;
}

async function callSessionTool(ctx: CodexThreadContext, call: AgentToolCall, signal?: AbortSignal) {
  if (ctx.options.browser && !browserBusCall(call))
    return create(AgentToolResultSchema, {
      callId: call.callId,
      isError: true,
      content: "Only a browser handoff or a text report is available.",
    });

  if (!call.connectorAccountId && (call.toolName === THREAD_SHELL || call.toolName === SSH_SHELL))
    return callCodexShell(ctx, call, signal);

  if (!call.connectorAccountId && isAgentBusTool(call.toolName)) {
    const entry = ctx.byPlatform.get(call.threadId);
    const native = entry?.platformToCodex.get(call.turnId);
    const published = entry && native && (await entry.turnStartPublication.wait(native));

    if (!published || published !== call.turnId || ctx.byPlatform.get(call.threadId) !== entry || signal?.aborted)
      return create(AgentToolResultSchema, { callId: call.callId, isError: true, content: UNCONFIRMED_TURN });
  }

  return ctx.options.callTool(call, signal);
}

/** Codex uses one timeout for all tools on an MCP server. */
function platformTimeout(spec: ThreadShellSpec) {
  if (advisorEnabled(spec)) return { tool_timeout_sec: ADVISOR_TOOL_TIMEOUT_MS / 1000 };

  if (
    spec.enableThreadShell ||
    spec.enableSshShell ||
    spec.enableWorktreeSwitch ||
    (spec.enableAgentBus && spec.depth === 0)
  )
    return { tool_timeout_sec: 360 };

  return {};
}

function platformConfig(server: PlatformMcp["server"], spec: ThreadShellSpec) {
  return {
    url: server.url,
    http_headers: Object.fromEntries(server.headers.map((h) => [h.name, h.value])),
    // Canopy authorizes each operation in the worker or gateway.
    default_tools_approval_mode: "approve",
    required: true,
    ...platformTimeout(spec),
  };
}

/** A private transport per thread. External connector credentials remain in the gateway. */
export function codexConnectorMcp(ctx: CodexThreadContext) {
  const bridges = new Map<string, PlatformMcp>();
  const automation = new Map<string, { key: string; bridge: ReturnType<typeof automationMcp> }>();
  const closing = new Map<string, Set<Promise<void>>>();

  const retire = (threadId: string, bridge: ReturnType<typeof automationMcp>) => {
    if (!bridge) return;
    let retired = closing.get(threadId);

    if (!retired) {
      retired = new Set();
      closing.set(threadId, retired);
    }

    const pending = bridge.close().finally(() => retired.delete(pending));
    retired.add(pending);
    // Session teardown awaits these promises; handle rejections immediately during catalog replacement.
    void pending.catch(() => {});
  };

  const config = (spec: ThreadShellSpec) => {
    ctx.mcpSpecs.set(spec.threadId, spec);
    let bridge = bridges.get(spec.threadId);

    if (!bridge) {
      const { readMedia } = ctx.options;

      bridge = platformMcp({
        ...(readMedia && {
          mediaTools: () => recordingTools,
          readMedia: (name, args, audio) => readMedia(spec.threadId, name, args, audio),
        }),
        get mediaAudio() {
          return ctx.byPlatform.get(spec.threadId)?.audioInput === true;
        },
        threadId: spec.threadId,
        depth: spec.depth,
        ...(spec.browserOnly && { restrictedTools: browserBusTools }),
        get enableAdvisor() {
          return advisorEnabled(ctx.mcpSpecs.get(spec.threadId));
        },
        get enableMemory() {
          return ctx.mcpSpecs.get(spec.threadId)?.enableMemory ?? false;
        },
        get enableThreadShell() {
          return Boolean(ctx.mcpSpecs.get(spec.threadId)?.enableThreadShell);
        },
        get enableSshShell() {
          return Boolean(ctx.mcpSpecs.get(spec.threadId)?.enableSshShell);
        },
        get agentBus() {
          return sessionTools(ctx.mcpSpecs.get(spec.threadId));
        },
        get connectorTools() {
          return ctx.mcpSpecs.get(spec.threadId)?.connectorTools ?? [];
        },
        turnId: (name) => {
          const entry = ctx.byPlatform.get(spec.threadId);

          return name === THREAD_SHELL || name === SSH_SHELL ? shellTurnId(entry) : latestActiveTurn(entry);
        },
        callTool: (call, signal) => callSessionTool(ctx, call, signal),
        record: (init) =>
          Effect.runPromise(
            ctx.options.recordEvent?.(ctx.journal, spec.threadId, init) ?? ctx.journal.append(spec.threadId, init),
          ).then((event) => {
            ctx.options.publish(event);

            return event;
          }),
      });
      bridges.set(spec.threadId, bridge);
    }

    const key = automationMcpKey(spec);
    let local = automation.get(spec.threadId);

    if (!local || local.key !== key) {
      retire(spec.threadId, local?.bridge);
      local = {
        key,
        bridge: automationMcp(ctx.options, spec, () => latestActiveTurn(ctx.byPlatform.get(spec.threadId))),
      };
      automation.set(spec.threadId, local);
    }

    return {
      mcp_servers: {
        canopy_connectors: platformConfig(bridge.server, spec),
        ...Object.fromEntries(
          (local.bridge?.servers ?? []).map((server) => [
            server.name,
            {
              url: server.url,
              http_headers: server.headers,
              ...(spec.browserOnly && { enabled_tools: browserOnlyTools }),
              default_tools_approval_mode: "approve",
              required: true,
              ...(server.timeoutMs && { tool_timeout_sec: server.timeoutMs / 1000 }),
            },
          ]),
        ),
      },
    };
  };

  return {
    config,
    releaseIdle(threadId: string) {
      automation.get(threadId)?.bridge?.releaseIdle();
    },
    unload: async (threadId: string) => {
      const bridge = bridges.get(threadId);
      const local = automation.get(threadId);
      bridges.delete(threadId);
      automation.delete(threadId);
      bridge?.close();
      await Promise.all([...(closing.get(threadId) ?? []), local?.bridge?.close()]);
      closing.delete(threadId);
    },
    close: async () => {
      for (const bridge of bridges.values()) bridge.close();
      await Promise.all([
        ...[...closing.values()].flatMap((retired) => [...retired]),
        ...[...automation.values()].map((local) => local.bridge?.close()),
      ]);
      automation.clear();
      bridges.clear();
    },
  };
}

/** A native catalog check waits for connection startup and rejects partial/failed attachment. */
export const refreshCodexConnectors = (
  ctx: CodexThreadContext,
  reconfigure: ReturnType<typeof threadSessions>["reconfigure"],
  spec: ThreadShellSpec,
  entry: Entry,
  previous: ThreadShellSpec | undefined,
) =>
  Effect.gen(function* () {
    if (previous && catalogKey(previous) !== catalogKey(spec)) entry = yield* reconfigure(spec, entry);

    const inventory = yield* ctx.codex
      .request("mcpServerStatus/list", {
        threadId: entry.codexId,
        ...(!spec.browserOnly && { serverName: "canopy_connectors" }),
      })
      .pipe(Effect.mapError(fail(spec.threadId, "connectors")));

    const server = inventory.data.find((s) => s.name === "canopy_connectors");

    if (spec.browserOnly) {
      const browser = inventory.data.find((s) => s.name === "agent_browser");

      if (
        inventory.nextCursor ||
        inventory.data.length !== 2 ||
        inventory.data.some((s) => s.resources.length || s.resourceTemplates.length) ||
        browser?.runtimeStatus !== "connected" ||
        browser.toolsError ||
        !browser.tools["agent_browser_snapshot"] ||
        !browser.tools["agent_browser_open"] ||
        Object.keys(browser.tools).some((name) => !browserOnlyTools.includes(name))
      )
        return yield* new CodexThreadError({
          threadId: spec.threadId,
          operation: "browser-only",
          message: "Codex could not verify the restricted Browser catalog.",
        });
    }

    const expected = [
      ...(ctx.options.readMedia ? recordingTools.map((tool) => tool.name) : []),
      ...spec.connectorTools.map((t) => t.name),
      ...sessionTools(spec),
      ...(advisorEnabled(spec) ? [ASK_ADVISOR] : []),
      ...(spec.enableThreadShell ? [THREAD_SHELL] : []),
      ...(spec.enableSshShell ? [SSH_SHELL] : []),
      ...threadMemoryTools(spec.enableMemory).map((t) => t.name),
    ].sort();

    if (
      server?.runtimeStatus !== "connected" ||
      server.toolsError ||
      JSON.stringify(Object.keys(server.tools).sort()) !== JSON.stringify(expected)
    )
      return yield* new CodexThreadError({
        threadId: spec.threadId,
        operation: "connectors",
        message: "Codex could not load connector tools",
      });

    return entry;
  }).pipe(
    Effect.tapError(() =>
      Effect.sync(() => {
        if (previous) ctx.mcpSpecs.set(spec.threadId, previous);
      }),
    ),
  );
