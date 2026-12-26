import { advisorEnabled } from "../advisor-tool.ts";
import { agentBusToolsFor } from "@canopy/domain";
import { isDeepStrictEqual } from "node:util";
import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, Provider } from "@canopy/contracts";
import type { McpToolsListed } from "../../agent-tools-mcp/index.ts";
import { threadSecretOutputGuard } from "../../runtime/thread-secrets.ts";
import { platformMcp } from "../mcp-bus.ts";
import { scopedMedia } from "../mcp-media.ts";
import { SSH_SHELL } from "../ssh-shell-tool.ts";
import { THREAD_SHELL, type ThreadShellSpec } from "../thread-shell-tool.ts";
import type { AcpThreadOptions, AcpThreadSession } from "./thread-types.ts";

function shellAllowed(entry: AcpThreadSession) {
  return entry.prompting && !entry.client.closed && entry.turn?.signal.aborted === false && !entry.client.planMode;
}

function shellGuard(current: () => AcpThreadSession | undefined, turnId: string, signal?: AbortSignal) {
  const entry = current();
  const turn = entry?.turn;
  const sessionId = entry?.session.sessionId;

  return () =>
    !!entry &&
    !signal?.aborted &&
    current() === entry &&
    entry.turn === turn &&
    entry.turnId === turnId &&
    entry.session.sessionId === sessionId &&
    shellAllowed(entry);
}

export function acpThreadBus(
  options: AcpThreadOptions,
  spec: ThreadShellSpec,
  current: () => AcpThreadSession | undefined,
  toolsListed: McpToolsListed,
  mediaAudio: boolean,
) {
  if (
    !spec.enableAgentBus &&
    !spec.enableMemory &&
    !spec.enableThreadShell &&
    !spec.enableSshShell &&
    !advisorEnabled(spec) &&
    !spec.connectorTools.length &&
    !options.viewImage &&
    !options.readMedia
  )
    return undefined;
  const { redact } = threadSecretOutputGuard(spec.threadId);

  const tools = agentBusToolsFor(
    spec.depth,
    spec.hasDelegatingBot,
    spec.enableWorktreeSwitch,
    spec.enablePluginProposal,
  );

  return platformMcp({
    toolsListed,
    threadId: spec.threadId,
    depth: spec.depth,
    enableMemory: spec.enableMemory,
    enableThreadShell: Boolean(spec.enableThreadShell),
    enableSshShell: Boolean(spec.enableSshShell),
    enableAdvisor: advisorEnabled(spec),
    agentBus: !spec.enableAgentBus
      ? false
      : spec.provider === Provider.ACP
        ? tools.filter((tool) => tool !== "list_project_secrets" && tool !== "request_secret")
        : tools,
    turnId: (name) => {
      const entry = current();

      if (!entry || ((name === THREAD_SHELL || name === SSH_SHELL) && !shellAllowed(entry))) return "";

      return entry.turnId;
    },
    callTool: async (call, signal) => {
      const shellCurrent =
        !call.connectorAccountId && (call.toolName === THREAD_SHELL || call.toolName === SSH_SHELL)
          ? shellGuard(current, call.turnId, signal)
          : undefined;

      if (shellCurrent && !shellCurrent())
        return create(AgentToolResultSchema, {
          callId: call.callId,
          isError: true,
          content: "The active ACP session does not allow this shell request.",
        });

      const result = shellCurrent
        ? await options.callTool(call, signal, undefined, shellCurrent)
        : await options.callTool(call, signal);

      return { ...result, content: redact(result.content) };
    },
    connectorTools: spec.connectorTools,
    record: (event) => options.record(spec.threadId, event),
    ...scopedMedia(options, spec.threadId, spec.cwd),
    mediaAudio,
    toolUseId: (name, args) => {
      const entry = current();

      if (!entry?.turnId) return undefined;

      for (const [id, use] of entry.toolUses)
        if (use.name === name && isDeepStrictEqual(use.args, args)) {
          entry.toolUses.delete(id);

          return `${entry.turnId}:${id}`;
        }

      return undefined;
    },
  });
}
