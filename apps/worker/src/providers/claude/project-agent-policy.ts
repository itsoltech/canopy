import { BUILTIN_TOOL_NAMES, type Options, type Query } from "@anthropic-ai/claude-agent-sdk";
import type { ThreadSpec } from "@canopy/contracts";
import { withDeadline } from "../deadline.ts";
import {
  claudeNativeToolOptions,
  CLAUDE_SCHEDULING_TOOLS,
  CLAUDE_SUBAGENT_TOOLS,
  DEFAULT_NATIVE_TOOL_POLICY,
  type NativeToolPolicy,
} from "../native-tools.ts";
import { BUS_SERVER } from "./mapping.ts";

const builtin: ReadonlySet<string> = new Set(BUILTIN_TOOL_NAMES);
const legacy: ReadonlySet<string> = new Set(["Task", "MultiEdit"]);
const mcpSelector = /^mcp__(?:\*|[\w-]+(?:__(?:\*|[\w-]+))?)$/u;
const skillName = /^[a-zA-Z0-9][\w.-]*(?::[a-zA-Z0-9][\w.-]*)?$/u;
const delegationTools = ["spawn_thread", "start_thread", "send_message"].map((name) => `mcp__${BUS_SERVER}__${name}`);
const restrictedReadTools: ReadonlySet<string> = new Set(["Read", "Grep", "Glob"]);

export const policyOverrides: ReadonlySet<string> = new Set([
  "allowedtools",
  "disallowedtools",
  "toolaliases",
  "permissionmode",
  "permissionprompttool",
  "permissionprompts",
  "dangerouslyskippermissions",
  "allowdangerouslyskippermissions",
  "mcpconfig",
  "strictmcpconfig",
  "settings",
  "settingsources",
  "managedsettings",
  "projectconfigroot",
  "plugindir",
  "plugindirnomcp",
  "agent",
  "agents",
  "systemprompt",
  "systempromptfile",
  "systempromptsnapshot",
  "appendsystemprompt",
  "appendsystempromptfile",
  "inputformat",
  "outputformat",
  "continue",
  "resume",
  "sessionid",
  "forksession",
  "frompr",
  "resumesessionat",
  "resumedropsturn",
  "cloud",
  "desktop",
  "teleport",
  "remotecontrol",
  "background",
  "bg",
  "worktree",
  "tmux",
]);

export function activeProjectAgentPolicy(policy: ThreadSpec["agentToolPolicy"]) {
  return policy && (policy.hasTools || policy.tools.length || policy.disallowedTools.length || policy.skills.length)
    ? policy
    : undefined;
}

export function claudeRoleRestrictsTools(policy: ThreadSpec["agentToolPolicy"]): boolean {
  return Boolean(policy && (policy.hasTools || policy.tools.length || policy.disallowedTools.length));
}

export function projectAgentPolicyKey(policy: ThreadSpec["agentToolPolicy"]): string {
  const active = activeProjectAgentPolicy(policy);

  return active ? JSON.stringify([active.hasTools, active.tools, active.disallowedTools, active.skills]) : "";
}

export function claudeProjectAgentPolicy(
  policy: ThreadSpec["agentToolPolicy"],
  launch: Pick<Options, "env" | "extraArgs">,
  nativeTools: NativeToolPolicy,
  customSandbox: boolean,
) {
  const native = claudeNativeToolOptions(customSandbox ? DEFAULT_NATIVE_TOOL_POLICY : nativeTools);
  const platformDenials = [...native.disallowedTools, ...(customSandbox ? ["PowerShell"] : [])];

  if (!policy) return { allowlist: false, toolOptions: { disallowedTools: platformDenials } };

  const unsupported = policy.tools.find((name) => !builtin.has(name));

  if (unsupported)
    throw new Error(`Unsupported Claude tool "${unsupported}". Use exact Claude built-in names in tools.`);

  const unsupportedDenial = policy.disallowedTools.find(
    (name) => !builtin.has(name) && !legacy.has(name) && !mcpSelector.test(name),
  );

  if (unsupportedDenial)
    throw new Error(
      `Unsupported Claude tool "${unsupportedDenial}". Use exact built-in names or MCP tool or server names in disallowedTools.`,
    );

  if (policy.skills.some((name) => name.length > 160 || !skillName.test(name)))
    throw new Error("Use exact skill names or plugin:skill names in this agent role's skills list.");

  const allowlist = policy.hasTools || policy.tools.length > 0;
  const restrictTools = claudeRoleRestrictsTools(policy);

  const denied = new Set([
    ...platformDenials,
    ...policy.disallowedTools,
    ...(restrictTools ? [...CLAUDE_SUBAGENT_TOOLS, ...CLAUDE_SCHEDULING_TOOLS, ...delegationTools] : []),
  ]);

  const tools = [...new Set(policy.tools)].filter((name) => builtin.has(name) && !denied.has(name));
  checkRoleLaunchOptions(launch, allowlist, tools, policy.skills.length > 0);

  if (allowlist) {
    const included = new Set(tools);

    for (const name of [...builtin, ...legacy]) {
      if (!included.has(name)) denied.add(name);
    }

    denied.add("mcp__*");
  }

  return { allowlist, toolOptions: { ...(allowlist && { tools }), disallowedTools: [...denied] } };
}

function checkRoleLaunchOptions(
  { env, extraArgs }: Pick<Options, "env" | "extraArgs">,
  allowlist: boolean,
  tools: readonly string[],
  includesSkills: boolean,
): void {
  const restricted = Object.entries(env ?? {}).some(
    ([name, value]) =>
      name.toUpperCase() === "CLAUDE_CODE_RESTRICTED" && /^(?:1|true|yes|on)$/iu.test(value?.trim() ?? ""),
  );

  const flags = Object.keys(extraArgs ?? {}).map((name) => ({
    name,
    normalized: name.toLowerCase().replaceAll("-", ""),
  }));

  for (const { name, normalized: flag } of flags) {
    if (policyOverrides.has(flag) || (allowlist && flag === "tools"))
      throw new Error(`Remove --${name} from the Claude launch arguments to enforce this agent role.`);

    if (includesSkills && (flag === "disableslashcommands" || flag === "safemode"))
      throw new Error(
        `Remove --${name} from the Claude launch arguments to make this agent role's required skills available.`,
      );
  }

  // Claude's --tools can re-enable tools which its restricted mode normally removes.
  if (
    (restricted || flags.some((flag) => flag.normalized === "restricted")) &&
    tools.some((tool) => !restrictedReadTools.has(tool))
  )
    throw new Error(
      "Claude can use an explicit allowlist to re-enable tools excluded by restricted mode. Use Read, Grep, or Glob in the role's tools list, or inherit the instance's tools.",
    );
}

export function unavailableRoleSkill(name: string, customSandbox = false): Error {
  if (customSandbox)
    return new Error(
      `Claude skill "${name}" is unavailable with the selected Sandbox profile. Choose a skill available in this profile or a session that includes this skill.`,
    );

  return new Error(
    `Claude skill "${name}" is unavailable in this session. Install or enable it for the selected worker and Claude instance, or update the role's skills list.`,
  );
}

export async function checkClaudeProjectAgentStartup(
  query: Query,
  skills: readonly string[],
  customSandbox: boolean,
): Promise<void> {
  const initialized = await withDeadline(query.initializationResult(), 15_000, () => undefined).catch(() => undefined);

  if (!initialized)
    throw new Error(
      "Claude could not initialize this agent role. Check the selected Claude instance and its launch arguments.",
    );

  if (!skills.length) return;

  const available = new Set(initialized.commands.filter((entry) => !entry.builtin).map((entry) => entry.name));

  for (const skill of skills) {
    if (!available.has(skill)) throw unavailableRoleSkill(skill, customSandbox);
  }
}
