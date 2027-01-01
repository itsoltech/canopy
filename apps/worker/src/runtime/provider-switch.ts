import { grokSessionCheckpoint } from "../providers/grok/session-state.ts";
import { Provider, type PrepareThreadProvider, type ThreadSpec } from "@canopy/contracts";
import { Context, Effect } from "effect";
import { adoptGrokHistory, grokCheckpoint } from "../providers/grok/provider-copy.ts";
import { Journal } from "../journal/index.ts";
import { ClaudeThreads } from "../providers/claude/threads.ts";
import { CodexThreads } from "../providers/codex/threads.ts";
import { acpHarness, CommandError, type CommandOutput } from "./host-types.ts";
import type { HostContext } from "./host-context.ts";
import { instanceKey } from "./instance-runtimes.ts";
import { requireThreadPermission } from "./permission-commands.ts";
import { projectAgentPolicyKey } from "../providers/claude/project-agent-policy.ts";

export function requireCurrentProvider(ctx: HostContext, spec: ThreadSpec) {
  if (!ctx.state.options.runtime.runSync(Journal.use((j) => j.providerMatches(spec))))
    throw new CommandError("THREAD_PROVIDER_CHANGED", "This command belongs to a previous provider profile.", true);
}

function requireIdle(ctx: HostContext, id: string) {
  const state = ctx.state;

  if (
    [...state.running].some((key) => key.startsWith(id + "/")) ||
    [...state.acp.values()].some((handle) => handle.runtime.running(id)) ||
    [...state.claude.values()].some((handle) => Context.get(handle.context, ClaudeThreads).running(id)) ||
    [...state.codex.values()].some((handle) => Context.get(handle.context, CodexThreads).running(id)) ||
    [...state.interactions.values()].some(({ request }) => request.threadId === id) ||
    [...state.toolCalls.values()].some(({ call }) => call.threadId === id) ||
    [...state.shellRuns.values()].some((run) => run.threadId === id)
  )
    throw new CommandError(
      "THREAD_BUSY",
      "Finish the current turn and its pending interactions before switching providers.",
      true,
    );

  if (
    [...state.claude.values()].some((handle) => Context.get(handle.context, ClaudeThreads).backgroundTasks().has(id)) ||
    [...state.codex.values()].some((handle) => Context.get(handle.context, CodexThreads).backgroundTasks().has(id))
  )
    throw new CommandError("THREAD_BUSY", "Stop this thread’s background tasks before switching providers.", true);
}

async function prepareSession(ctx: HostContext, spec: ThreadSpec, candidate: string, source: ThreadSpec) {
  if (spec.provider === Provider.CODEX)
    return ctx.ops.runCodex(
      Provider.CODEX,
      (threads) => threads.prepareProvider(spec, candidate),
      ctx.ops.codexGroupOf(spec.providerProfileId),
    );

  if (spec.provider === Provider.CLAUDE)
    return ctx.ops.runClaude((threads) => threads.prepareProvider(spec, candidate), spec.providerProfileId || "native");
  const harness = acpHarness(spec.provider);

  if (!harness) throw new CommandError("PROVIDER_UNAVAILABLE", "The selected provider is unavailable.", true);

  if (harness === "grok" && candidate) {
    const profileId =
      source.provider === Provider.GROK && source.providerThreadId === candidate
        ? source.providerProfileId
        : spec.providerProfileId;

    const allowed = await ctx.state.options.runtime.runPromise(
      Journal.use((j) =>
        Effect.gen(function* () {
          if (yield* j.hasProjectSecretHistory(spec.threadId, candidate)) return;

          return yield* grokSessionCheckpoint(j, spec.threadId, profileId, candidate);
        }),
      ),
    );

    const copied =
      allowed &&
      (await Effect.runPromise(
        Effect.try(
          () =>
            grokCheckpoint(ctx.state.grokSessions(profileId), spec.cwd, candidate) === allowed &&
            adoptGrokHistory(
              ctx.state.grokSessions(profileId),
              ctx.state.grokSessions(spec.providerProfileId),
              spec.cwd,
              candidate,
            ),
        ).pipe(Effect.orElseSucceed(() => false)),
      ));

    if (copied) {
      const providerThreadId = await ctx.ops
        .runAcp(`grok/${spec.providerProfileId || "native"}`, (threads) =>
          threads.prepareProvider({ ...spec, providerThreadId: candidate }),
        )
        .catch((error: Error) => {
          if (/cannot reopen|no session|session.*not found|different session ID/i.test(error.message)) return "";
          throw error;
        });

      if (providerThreadId) return { providerThreadId, resumed: true };
    }
  }

  const providerThreadId = await ctx.ops.runAcp(instanceKey(harness, spec.providerProfileId), (threads) => {
    ctx.state.secrets.setProvider(spec.threadId, spec.provider);

    return threads.prepareProvider(spec);
  });

  return { providerThreadId, resumed: false };
}

export async function prepareThreadProvider(ctx: HostContext, request: PrepareThreadProvider): Promise<CommandOutput> {
  const { source, target, operationId, reusableProviderThreadId } = request;

  if (!operationId || !target?.threadId || !source || source.threadId !== target.threadId || source.cwd !== target.cwd)
    throw new CommandError("INVALID_COMMAND", "Provider preparation requires the same thread and workspace.", true);

  if (target.providerBindingId !== operationId)
    throw new CommandError("INVALID_COMMAND", "The provider binding does not match its preparation.", true);

  if (projectAgentPolicyKey(source.agentToolPolicy) !== projectAgentPolicyKey(target.agentToolPolicy))
    throw new CommandError(
      "AGENT_ROLE_POLICY_CHANGED",
      "Provider switching must preserve this agent role's tool policy.",
      true,
    );

  requireThreadPermission(ctx, target);
  const id = target.threadId;

  const journal = <A>(use: (j: Journal["Service"]) => Effect.Effect<A, unknown>) =>
    ctx.state.options.runtime.runPromise(Journal.use(use));

  const replay = await journal((j) => j.providerSwitchResult(target, operationId));

  if (replay) return { preparedThreadProvider: replay };
  await ctx.ops.prepareThread(id);

  return ctx.state.turnAdmissions.start(id, async (current) => {
    const remembered = await journal((j) => j.providerSwitchResult(target, operationId));

    if (remembered) return { preparedThreadProvider: remembered };

    const guard = () => {
      if (
        !current() ||
        ctx.state.closedThreads.has(id) ||
        ctx.state.unloadingThreads.has(id) ||
        ctx.state.rewindingThreads.has(id) ||
        ctx.state.shuttingDown ||
        ctx.state.closing
      )
        throw new CommandError("THREAD_CLOSED", "The thread closed during provider preparation.", true);
    };

    guard();
    requireCurrentProvider(ctx, source);
    requireIdle(ctx, id);
    ctx.ops.checkCwd(target.cwd);

    if (ctx.state.nextWorkspaces.has(id) && ctx.state.nextWorkspaces.get(id) !== target.cwd)
      throw new CommandError("WORKTREE_CHANGED", "The workspace changed before provider preparation.", true);
    // Release every writer, including a cached instance that is no longer in the latest configuration.
    const releases = await Promise.allSettled([ctx.shells.closeThread(id), ...ctx.ops.unloadProviders(id)]);
    const failed = releases.find((result) => result.status === "rejected");

    if (failed) throw failed.reason;
    guard();
    requireIdle(ctx, id);
    const sourceJournalSeq = await journal((j) => j.sourceJournalSeq(id));

    while (!(await journal((j) => j.sourceAcknowledged(id, sourceJournalSeq)))) {
      guard();
      await Bun.sleep(50);
    }

    guard();
    // A native return may refer to an earlier target session. Each adapter verifies ownership and protection.
    const candidate = request.allowNative ? reusableProviderThreadId : "";
    // Match createThread's catalog. An ACP agent without restore support must reuse this session on its first turn.
    const spec = ctx.shells.catalog({ ...target, providerThreadId: "" });
    const result = await prepareSession(ctx, spec, candidate, source);
    guard();
    await journal((j) =>
      j.rememberPreparedProvider(
        target,
        operationId,
        result.providerThreadId,
        result.resumed,
        sourceJournalSeq,
        source.providerBindingId,
      ),
    );

    return { preparedThreadProvider: { ...result, sourceJournalSeq } };
  });
}
