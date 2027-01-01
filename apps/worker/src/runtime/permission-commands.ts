import { PermissionMode, Provider, type ThreadSpec, type UpdateTurnPermissions } from "@canopy/contracts";
import { permissionGuidance, supportsThreadPermission } from "@canopy/domain/harnesses";
import { Context, Effect } from "effect";
import { Journal } from "../journal/index.ts";
import { ClaudeThreads } from "../providers/claude/threads.ts";
import { validLivePermissionMode } from "../providers/claude/live-permissions.ts";
import { activeProjectAgentPolicy, claudeRoleRestrictsTools } from "../providers/claude/project-agent-policy.ts";
import type { NativeToolPolicy } from "../providers/native-tools.ts";
import type { HostContext } from "./host-context.ts";
import { CommandError, type CommandOutput } from "./host-types.ts";

/** Validate the effective mode before starting a CLI, preparing files or running composer shell input. */
export function requireThreadPermission(ctx: HostContext, spec: ThreadSpec, mode = spec.permissionMode): void {
  if (spec.provider !== Provider.CLAUDE && activeProjectAgentPolicy(spec.agentToolPolicy))
    throw new CommandError(
      "AGENT_ROLE_POLICY_UNSUPPORTED",
      "Choose Claude to enforce this agent role's tools or skills, or choose a role without these requirements.",
      true,
    );

  if (!supportsThreadPermission(spec.provider, mode))
    throw new CommandError("PERMISSION_MODE_UNSUPPORTED", permissionGuidance(spec.provider), true);

  if (mode === PermissionMode.FULL_ACCESS && ctx.state.options.fullAccess === false)
    throw new CommandError("FULL_ACCESS_DISABLED", "Full access is turned off on this computer's worker", true);
}

export function requireAdvisorReadOnly(spec: ThreadSpec, native: NativeToolPolicy | undefined): void {
  if (!native) return;

  const orchestration = native.nativeScheduling || native.nativeSubagents;

  const unsafe =
    (spec.provider === Provider.CODEX && (orchestration || native.nativeConnectors)) ||
    (spec.provider === Provider.CLAUDE &&
      orchestration &&
      !spec.sandboxProfile &&
      !claudeRoleRestrictsTools(spec.agentToolPolicy));

  if (unsafe)
    throw new CommandError(
      "ADVISOR_READ_ONLY_UNAVAILABLE",
      "This agent cannot run a read-only follow-up while native tools are enabled. The advisor’s findings appear in the conversation.",
      true,
    );
}

export async function updateTurnPermissions(ctx: HostContext, request: UpdateTurnPermissions): Promise<CommandOutput> {
  const { threadId, turnId, permissionMode } = request;

  if (!validLivePermissionMode(permissionMode))
    throw new CommandError("INVALID_PERMISSION_MODE", "Choose a permission mode", true);

  if (permissionMode === PermissionMode.FULL_ACCESS && ctx.state.options.fullAccess === false)
    throw new CommandError("FULL_ACCESS_DISABLED", "Full access is turned off on this computer's worker", true);

  const current = () =>
    !!threadId &&
    !!turnId &&
    ctx.state.running.has(`${threadId}/${turnId}`) &&
    !ctx.state.closedThreads.has(threadId) &&
    !ctx.state.rewindingThreads.has(threadId) &&
    !ctx.state.shuttingDown &&
    !ctx.state.closing &&
    !ctx.state.options.runtime.runSync(Journal.use((j) => j.wasInterrupted(threadId, turnId)));

  if (!current()) throw new CommandError("TURN_NOT_RUNNING", "the turn is not running on this worker", true);

  const claude = [...ctx.state.claude].find(([, handle]) =>
    Context.get(handle.context, ClaudeThreads).running(threadId),
  );

  if (!claude || ctx.state.threadProviders.get(threadId) !== Provider.CLAUDE)
    throw new CommandError("PERMISSION_UPDATE_UNSUPPORTED", "Live permission changes require a Claude turn", true);

  const applied = ctx.shells.changingPermissions(threadId, turnId);
  await ctx.ops.runClaude(
    (threads) =>
      threads
        .updateTurnPermissions(threadId, turnId, permissionMode, current)
        .pipe(
          Effect.catchTag("PermissionUpdateError", (error) =>
            Effect.die(new CommandError(error.code, error.message, true)),
          ),
        ),
    claude[0],
    true,
  );
  applied?.();

  return {};
}
