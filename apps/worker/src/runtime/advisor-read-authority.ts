import { PermissionMode, Provider, type ThreadSpec } from "@canopy/contracts";
import { Context } from "effect";
import { Journal } from "../journal/index.ts";
import { CodexThreads } from "../providers/codex/threads.ts";
import type { HostContext } from "./host-context.ts";
import { instanceKey } from "./instance-runtimes.ts";

/** Only the primary adapter can attest a read grant for this exact placement and admitted turn. */
export function advisorCanInspect(ctx: HostContext, spec: ThreadSpec, turnId: string): boolean {
  const { state } = ctx;
  const { threadId, providerProfileId } = spec;

  if (
    spec.provider !== Provider.CODEX ||
    spec.sandboxProfile ||
    // The Windows command sandbox may run under a different OS user with different directory ACLs.
    (process.platform === "win32" && spec.permissionMode !== PermissionMode.FULL_ACCESS) ||
    spec.agentToolPolicy?.hasTools ||
    spec.agentToolPolicy?.tools.length ||
    spec.agentToolPolicy?.disallowedTools.length ||
    state.cwds.get(threadId) !== spec.cwd ||
    state.nextWorkspaces.has(threadId) ||
    state.threadProviders.get(threadId) !== Provider.CODEX ||
    state.threadInstances.get(threadId) !== instanceKey("codex", providerProfileId)
  )
    return false;
  const group = ctx.ops.codexGroupOf(providerProfileId);

  if (state.staleRuntimes.has(`codex/${group}`)) return false;
  const handle = state.codex.get(group);

  return (
    !!handle &&
    Context.get(handle.context, CodexThreads).permitsAdvisorInspection(spec, turnId) &&
    state.options.runtime.runSync(Journal.use((j) => j.providerMatches(spec)))
  );
}
