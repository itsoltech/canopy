import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveSettings, type HookCallback, type Options } from "@anthropic-ai/claude-agent-sdk";
import type { AgentToolCall } from "@canopy/contracts";
import { isString } from "../json.ts";
import { THREAD_SHELL, type ThreadShellSpec } from "../thread-shell-tool.ts";
import { SSH_SHELL } from "../ssh-shell-tool.ts";
import { checkSkippedClaudeSettings } from "./sandbox-profile.ts";
import { policyOverrides } from "./project-agent-policy.ts";
import { claudePermissions } from "./permissions.ts";
import { pendingSessionMode } from "./mode-switch.ts";
import type { claudeRuntime } from "./session-runtime.ts";
import type { Session } from "./thread-types.ts";
import { BUS_SERVER } from "./mapping.ts";

type InHome = ReturnType<typeof claudeRuntime>["inHome"];

type Launch = Pick<Options, "env" | "extraArgs" | "settings">;

export type ClaudeShellGuard = Awaited<ReturnType<typeof claudeShellGuard>>;

function stamp(path: string) {
  const stat = statSync(path, { throwIfNoEntry: false, bigint: true });

  return stat && [stat.dev, stat.ino, stat.ctimeNs].join("/");
}

// Bash rules and hooks do not apply to MCP. Keep execution native if the worker cannot mirror the policy.
async function inspect(spec: ThreadShellSpec, launch: Launch, home: string, inHome: InHome) {
  if (spec.enableThreadShell === undefined && spec.enableSshShell === undefined) return;

  if (spec.sandboxProfile || spec.browserOnly) return;

  const restricted = Object.entries(launch.env ?? {}).some(
    ([name, value]) =>
      name.toUpperCase() === "CLAUDE_CODE_RESTRICTED" && /^(?:1|true|yes|on)$/iu.test(value?.trim() ?? ""),
  );

  const flags = Object.keys(launch.extraArgs ?? {}).map((name) => name.toLowerCase().replaceAll("-", ""));

  if (
    restricted ||
    flags.some((name) => policyOverrides.has(name) || ["restricted", "tools", "safemode"].includes(name))
  )
    return;

  if (
    isString(launch.settings) ||
    launch.settings?.hooks ||
    launch.settings?.permissions?.deny?.length ||
    launch.settings?.permissions?.ask?.length
  )
    return;
  const files = [join(home, "remote-settings.json")];
  const roots = new Set([spec.cwd]);

  for (let dir = spec.cwd; ; dir = dirname(dir)) {
    files.push(join(dir, ".claude", "settings.json"), join(dir, ".claude", "settings.local.json"));

    if (stamp(join(dir, ".git")) || dirname(dir) === dir) {
      if (stamp(join(dir, ".git"))) roots.add(dir);
      break;
    }
  }

  const stamps = files.map(stamp);

  const sources = await inHome(home, async () => {
    const settings = [];

    for (const cwd of roots)
      settings.push(...(await resolveSettings({ cwd, settingSources: ["project", "local"] })).sources);

    return settings;
  });

  if (sources.some(({ source }) => source === "managed")) return;
  checkSkippedClaudeSettings(sources);

  return () => {
    try {
      return files.every((path, i) => stamp(path) === stamps[i]);
    } catch {
      return false;
    }
  };
}

export async function claudeShellGuard(
  spec: ThreadShellSpec,
  launch: Launch,
  session: () => Session | undefined,
  home: string,
  inHome: InHome,
) {
  const allowed = await inspect(spec, launch, home, inHome).catch(() => undefined);
  const seen = new Map<string, { tool: string; current(): boolean }>();

  // Only accept calls observed in the active main session. A background agent, Plan mode,
  // or a tool queued before an interrupt must never borrow a later turn's permissions.
  const before: HookCallback = async (input) => {
    const active = session();
    const turn = active?.turn;

    if (!active || !turn || input.hook_event_name !== "PreToolUse" || !allowed?.()) return {};
    const mode = active.mode;

    if (
      input.agent_id ||
      input.session_id !== active.sessionId ||
      input.permission_mode !== claudePermissions(mode).options.permissionMode ||
      input.mcp_server?.source !== "sdk" ||
      input.mcp_server.name !== BUS_SERVER ||
      pendingSessionMode(active)
    )
      return {};

    seen.set(input.tool_use_id, {
      tool: input.tool_name,
      current: () =>
        session() === active &&
        active.turn === turn &&
        !active.closing &&
        !active.abort.signal.aborted &&
        !turn.ended &&
        !turn.interrupting &&
        active.mode === mode &&
        !pendingSessionMode(active) &&
        allowed(),
    });

    return {};
  };

  return {
    get allowed() {
      return Boolean(allowed?.());
    },
    hook: { matcher: `^mcp__${BUS_SERVER}__(${THREAD_SHELL}|${SSH_SHELL})$`, hooks: [before] },
    admit(call: AgentToolCall) {
      if (call.connectorAccountId || (call.toolName !== THREAD_SHELL && call.toolName !== SSH_SHELL)) return;
      const source = seen.get(call.itemId);
      seen.delete(call.itemId);

      return () =>
        source?.tool === `mcp__${BUS_SERVER}__${call.toolName}` &&
        session()?.turn?.turnId === call.turnId &&
        source.current();
    },
  };
}
