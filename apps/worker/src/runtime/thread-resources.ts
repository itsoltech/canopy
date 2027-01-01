import { requireCurrentProvider } from "./provider-switch.ts";
import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, InteractionResponseSchema, type ThreadSpec } from "@canopy/contracts";
import { harnessOf } from "@canopy/domain/harnesses";
import { Context, Effect } from "effect";
import { Journal } from "../journal/index.ts";
import { browserGroup } from "../providers/codex/browser-only.ts";
import { instanceKey } from "./instance-runtimes.ts";
import { ClaudeThreads } from "../providers/claude/threads.ts";
import { CodexThreads } from "../providers/codex/threads.ts";
import { CommandError } from "./host-types.ts";
import type { HostContext } from "./host-context.ts";

const cleanupPending = () =>
  new CommandError("THREAD_CLEANUP_PENDING", "This thread is still closing. Wait a moment, then try again.", false);

/** Archive fences admission immediately; the durable unload command acknowledges only completed cleanup. */
export class ThreadResources {
  constructor(readonly ctx: HostContext) {}

  assignThreadWorkspace(spec: ThreadSpec): void {
    const { state, ops } = this.ctx;
    const id = spec.threadId;

    // Admission may have yielded between prepareThread and binding the workspace.
    if (state.closedThreads.has(id) || state.unloadingThreads.has(id)) throw cleanupPending();
    requireCurrentProvider(this.ctx, spec);
    const next = state.nextWorkspaces.get(id);

    if (next && next !== spec.cwd)
      throw new CommandError("WORKTREE_CHANGED", "This command belongs to the thread’s previous worktree.", true);

    const harness = harnessOf(spec.provider);

    if (!harness) throw new CommandError("PROVIDER_UNAVAILABLE", "The selected provider is unavailable.", true);
    ops.checkCwd(spec.cwd);
    const instance = spec.browserOnly ? "codex/" + browserGroup(id) : instanceKey(harness, spec.providerProfileId);
    const previous = state.cwds.get(id);

    if (previous !== spec.cwd) {
      // Rebinding after unload must not attribute late work in the old checkout to the new one.
      const busy =
        state.options.runtime.runSync(Journal.use((journal) => journal.hasOpenWork(id))) ||
        [...state.running].some((key) => key.startsWith(`${id}/`)) ||
        [...state.interactions.values()].some(({ request }) => request.threadId === id) ||
        [...state.claude.values()].some((handle) =>
          Context.get(handle.context, ClaudeThreads).backgroundTasks().has(id),
        ) ||
        [...state.codex.values()].some((handle) => Context.get(handle.context, CodexThreads).backgroundTasks().has(id));

      if (busy)
        throw new CommandError(
          "WORKTREE_BUSY",
          "Finish work in the previous worktree before starting another turn.",
          true,
        );
    }

    state.secrets.setProvider(id, spec.provider);
    state.imageExports.assign(id, spec.cwd, state.files.threadDir(id));
    state.cwds.set(id, spec.cwd);
    state.nextWorkspaces.delete(id);
    void state.heads.track(id, spec.cwd);
    state.threadProviders.set(id, spec.provider);
    state.threadInstances.set(id, instance);
  }

  async prepareThread(threadId: string): Promise<void> {
    const current = this.ctx.state.turnAdmissions.current(threadId);
    await this.ctx.state.threadCleanup.get(threadId);

    if (this.ctx.state.closedThreads.has(threadId))
      throw new CommandError(
        "THREAD_CLOSED",
        "This thread is archived or deleted. Unarchive or restore it to continue.",
        true,
      );

    if (!current() || this.ctx.state.unloadingThreads.has(threadId)) throw cleanupPending();
    await this.ctx.state.agentTools.threadOpened(threadId);

    if (!current() || this.ctx.state.closedThreads.has(threadId) || this.ctx.state.unloadingThreads.has(threadId))
      throw cleanupPending();
    this.ctx.state.secrets.openThread(threadId);
  }

  releaseThread(threadId: string): Promise<void> {
    const state = this.ctx.state;
    const pending = state.threadCleanup.get(threadId);

    if (pending) return pending;
    state.unloadingThreads.add(threadId);
    state.agentTools.fenceThread(threadId);
    this.ctx.advisors.cancel(threadId);
    state.turnAdmissions.invalidate(threadId);
    state.heads.untrack(threadId);
    state.markdownImages.closeThread(threadId);
    state.imageExports.closeThread(threadId);
    state.secrets.closeThread(threadId);
    this.#cancelRequests(threadId);

    const closing = this.#release(threadId)
      .then(() => {
        // Git and runtime admission still need these bindings until the last cleanup step succeeds.
        if (state.threadCleanup.get(threadId) !== closing) return;
        state.cwds.delete(threadId);
        state.nextWorkspaces.delete(threadId);
        state.threadProviders.delete(threadId);
        state.threadInstances.delete(threadId);

        if (state.browserSessions.delete(threadId)) void this.ctx.ops.reconcileRuntimes().catch(() => {});
        state.unloadingThreads.delete(threadId);
      })
      .catch(() => {
        throw cleanupPending();
      })
      .finally(() => {
        if (state.threadCleanup.get(threadId) === closing) state.threadCleanup.delete(threadId);
      });

    state.threadCleanup.set(threadId, closing);

    return closing;
  }

  async #release(threadId: string): Promise<void> {
    const state = this.ctx.state;
    const shells = [...state.shellRuns.values()].filter((run) => run.threadId === threadId);

    for (const run of shells) run.controller.abort();

    const local = Promise.allSettled([
      ...shells.map((run) => run.pending),
      this.ctx.shells.releaseThread(threadId),
      this.ctx.watchdogs.closeThread(threadId),
      this.ctx.ops.closeThreadResources(threadId),
      this.ctx.ops.stopThreadPreviews?.(threadId),
    ]);

    const first = await Promise.allSettled(this.unloadProviders(threadId));
    const admission = await Promise.allSettled([state.turnAdmissions.drain(threadId)]);
    // A create/start may have been preparing its native session when the lifecycle update arrived.
    const second = await Promise.allSettled(this.unloadProviders(threadId));
    const resources = await local;
    const native = await Promise.allSettled([state.agentTools.closeThread(threadId)]);

    state.heads.untrack(threadId);
    state.imageExports.closeThread(threadId);
    state.markdownImages.closeThread(threadId);
    state.secrets.closeThread(threadId);

    if ([...first, ...admission, ...second, ...native, ...resources].some((result) => result.status === "rejected"))
      throw new Error("Thread cleanup incomplete");
    await this.ctx.ops.closeOrphans((id) => id === threadId, "stopped_by_user");
  }

  unloadProviders(threadId: string, keep?: string): Promise<void>[] {
    const { state, ops } = this.ctx;
    const pending: Promise<void>[] = [];

    for (const id of state.claude.keys()) {
      if (keep !== `claude/${id}`) pending.push(ops.runClaude((threads) => threads.unload(threadId), id, true));
    }

    for (const id of state.codex.keys()) {
      const instance = `codex/${id}`;

      if (keep === instance) continue;
      pending.push(
        ops.useRuntime(instance, true, async () => {
          const handle = state.codex.get(id);

          if (handle)
            await ops.runIn(
              Effect.provide(
                CodexThreads.use((threads) => threads.unload(threadId)),
                handle.context,
              ),
            );
        }),
      );
    }

    for (const instance of state.acp.keys()) {
      if (keep !== instance) pending.push(ops.runAcp(instance, (threads) => threads.unload(threadId), true));
    }

    return pending;
  }

  #cancelRequests(threadId: string): void {
    for (const [id, pending] of this.ctx.state.interactions) {
      if (pending.request.threadId !== threadId) continue;
      this.ctx.state.interactions.delete(id);
      pending.resolve(create(InteractionResponseSchema, { requestId: id, cancelled: true }));
    }

    for (const [id, pending] of this.ctx.state.toolCalls) {
      if (pending.call.threadId !== threadId) continue;

      if (pending.cancel) {
        pending.cancel();
        continue;
      }

      this.ctx.state.toolCalls.delete(id);
      pending.resolve(create(AgentToolResultSchema, { callId: id, isError: true, content: "Thread closed" }));
    }
  }
}
