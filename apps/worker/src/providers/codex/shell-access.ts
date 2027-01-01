import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, type AgentToolCall } from "@canopy/contracts";
import type { v2 } from "@canopy/codex-protocol";
import { Effect } from "effect";
import type { ThreadShellSpec } from "../thread-shell-tool.ts";
import { SSH_SHELL } from "../ssh-shell-tool.ts";
import { codexPolicyScope } from "./advisor-permissions.ts";
import { shellPolicyFiles } from "./advisor-policy-files.ts";
import { confirmsVoicePermissions } from "./permissions.ts";
import type { CodexThreadContext, Entry } from "./thread-types.ts";
import { UNCONFIRMED_TURN } from "./turn-start-publication.ts";

export function shellScope(
  ctx: CodexThreadContext,
  spec: ThreadShellSpec,
  response: v2.ThreadStartResponse | v2.ThreadResumeResponse | v2.ThreadForkResponse,
) {
  if ((!spec.enableThreadShell && !spec.enableSshShell) || !confirmsVoicePermissions(spec.permissionMode, response))
    return;
  const files = shellPolicyFiles(spec.cwd, ctx.options.launch.env["CODEX_HOME"]);
  const hooks = ctx.projectSecrets?.shellHooks(spec.threadId, response.thread.id);

  return (
    files && {
      current: () => files() && (!hooks || hooks.current()),
      matchesHook: hooks?.matches,
      mode: spec.permissionMode,
    }
  );
}

/** HTTP MCP omits the native turn id. Only one live command can identify a caller. */
export function shellTurnId(entry: Entry | undefined) {
  if (!entry || entry.pendingTurns.size || entry.suppressedNativeTurns?.size || entry.activeTurns.size !== 1) return "";

  for (const [id, turn] of entry.activeTurns)
    if (turn.command && !turn.ending && !turn.interrupting && !entry.rollout?.ended.has(id)) return turn.platformId;

  return "";
}

export async function callCodexShell(ctx: CodexThreadContext, call: AgentToolCall, signal?: AbortSignal) {
  const { threadId, turnId, callId } = call;
  const entry = ctx.byPlatform.get(threadId);
  const native = entry?.platformToCodex.get(turnId);
  const reject = (content: string) => create(AgentToolResultSchema, { callId, isError: true, content });

  if (!entry || !native || signal?.aborted) return reject(UNCONFIRMED_TURN);
  const bound = entry.activeTurns.get(native);

  if (!bound || bound.platformId !== turnId || shellTurnId(entry) !== turnId) return reject(UNCONFIRMED_TURN);

  const current = () =>
    !signal?.aborted &&
    !ctx.failure &&
    !entry.pendingBinding &&
    ctx.byPlatform.get(threadId) === entry &&
    ctx.byCodex.get(entry.codexId) === entry &&
    entry.platformToCodex.get(turnId) === native &&
    entry.activeTurns.get(native) === bound &&
    bound.publishedTurnId === turnId &&
    shellTurnId(entry) === turnId;

  if ((await entry.turnStartPublication.wait(native)) !== turnId || !current()) return reject(UNCONFIRMED_TURN);

  const spec = ctx.mcpSpecs.get(threadId);
  const scope = entry.shellScope;
  const unavailable = "Canopy could not verify the Codex shell policy. Use the native Codex tools.";

  if (
    !scope ||
    !entry.builtinReadScope ||
    entry.sandboxProfile ||
    entry.sandboxProfileInvalid ||
    !(call.toolName === SSH_SHELL ? spec?.enableSshShell : spec?.enableThreadShell) ||
    !scope.current()
  )
    return reject(unavailable);

  // Only an actual shell request pays for policy RPCs. Recheck the same sources after owner approval.
  const policy = await Effect.runPromise(codexPolicyScope(ctx, entry.cwd, "shell"));

  const shellCurrent = () =>
    current() &&
    ctx.mcpSpecs.get(threadId) === spec &&
    entry.shellScope === scope &&
    entry.builtinReadScope &&
    scope.current() &&
    policy?.() === true;

  if (!shellCurrent()) return reject(unavailable);

  return ctx.options.callTool(call, signal, undefined, shellCurrent);
}
