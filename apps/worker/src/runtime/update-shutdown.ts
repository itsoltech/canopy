import { Context, Effect } from "effect";
import { BackgroundTaskKind } from "@canopy/contracts";
import type { BackgroundProcessScope } from "@canopy/process-governor";
import { Journal, type OpenBackgroundTask } from "../journal/index.ts";
import { ClaudeThreads } from "../providers/claude/threads.ts";
import { CodexThreads } from "../providers/codex/threads.ts";
import { hasForegroundUpdateWork, type WorkerForegroundWork, type WorkerUpdateWork } from "../update-work.ts";
import type { HostContext } from "./host-context.ts";
import type { HostState } from "./host-state.ts";
import { kindOf, taskOf } from "./host-types.ts";

export type WorkerStop = "shutdown" | "binary-update" | "forced-update" | "desktop-update";

const GRACE_MS = 30_000;

// Desktop's supervisor allows 10 s for the entire worker shutdown, including provider teardown.
const DESKTOP_GRACE_MS = 3_000;

export function foregroundWork(state: HostState): WorkerForegroundWork {
  const { admitting, running, generations, shellRuns } = state;
  const turns = running.size;
  const admissions = admitting + shellRuns.size + state.creativeRenders.size;

  // A native turn may already be bound to a harness before publication reaches the host.
  const publishingTurn =
    !turns &&
    !admissions &&
    ([...state.codex.values()].some(({ context }) => Context.get(context, CodexThreads).hasActiveTurns()) ||
      [...state.claude.values()].some(({ context }) => Context.get(context, ClaudeThreads).hasActiveTurns()));

  return {
    admissions: admissions + Number(publishingTurn),
    turns,
    generations: generations.size,
  };
}

export async function workerUpdateWork(state: HostState): Promise<WorkerUpdateWork> {
  const tasks = await state.options.runtime.runPromise(Journal.use((journal) => journal.openBackgroundTasks()));

  return { ...foregroundWork(state), backgroundTasks: tasks.length };
}

export async function shutdownWorkerHost(
  ctx: HostContext,
  close: () => Promise<void>,
  mode: WorkerStop,
  disconnect?: () => void,
): Promise<number> {
  // The download and atomic replacement can outlast the first idle snapshot. Keep the link
  // available for any natural completion before preventing new runtime work.
  while (mode === "binary-update" && hasForegroundUpdateWork(foregroundWork(ctx.state))) await Bun.sleep(250);
  ctx.state.shuttingDown = true;
  // Start cancelling before provider teardown. WorkerHost.close also waits for the processes to exit.
  void ctx.state.creativeRenders.close(true);

  try {
    await ctx.watchdogs.shutdown(mode === "shutdown" ? "worker_shutdown" : "worker_update");

    const before = await ctx.state.options.runtime.runPromise(
      Journal.use((j) =>
        j.beginShutdown(mode !== "shutdown").pipe(Effect.tap(() => Effect.sync(() => disconnect?.()))),
      ),
    );

    // Desktop has committed the restart, possibly via Restart now. Never wait for another turn here.
    if (before && (mode === "binary-update" || mode === "desktop-update")) {
      const grace = mode === "desktop-update" ? DESKTOP_GRACE_MS : GRACE_MS;
      await stopBackgroundForUpdate(ctx, ctx.state.options.updateBackgroundGraceMs ?? grace);
    }

    return before;
  } finally {
    await close();
  }
}

async function openBackgroundTasks(ctx: HostContext) {
  return ctx.state.options.runtime.runPromise(Journal.use((j) => j.openBackgroundTasks()));
}

interface NativeTaskStop {
  stop(): Effect.Effect<unknown, unknown>;
  hasScope: boolean;
}

function scopeOfTasks(ctx: HostContext, open: readonly OpenBackgroundTask[]) {
  const scopes = new Set<BackgroundProcessScope>();
  const native = new Map<string, NativeTaskStop>();
  const codexScopes = new Map<CodexThreads["Service"], BackgroundProcessScope | undefined>();

  const codex = [...ctx.state.codex.values()].map(({ context }) => {
    const threads = Context.get(context, CodexThreads);

    return { threads, tasks: threads.backgroundTasks() };
  });

  const claude = [...ctx.state.claude.values()].map(({ context }) => {
    const threads = Context.get(context, ClaudeThreads);

    return { threads, tasks: threads.backgroundTasks(), scopes: new Map<string, BackgroundProcessScope | undefined>() };
  });

  for (const task of open) {
    const { threadId, item } = task;
    const taskId = taskOf(item);

    if (!taskId) continue;
    const codexOwner = codex.find(({ tasks }) => tasks.get(threadId)?.includes(taskId));
    const claudeOwner = claude.find(({ tasks }) => tasks.get(threadId)?.includes(taskId));
    let scope: BackgroundProcessScope | undefined;

    if (codexOwner) {
      const { threads } = codexOwner;

      if (!codexScopes.has(threads)) codexScopes.set(threads, threads.backgroundProcessScope());
      scope = codexScopes.get(threads);
    } else if (claudeOwner && kindOf(item) === BackgroundTaskKind.SHELL) {
      if (!claudeOwner.scopes.has(threadId))
        claudeOwner.scopes.set(threadId, claudeOwner.threads.backgroundProcessScope(threadId));
      scope = claudeOwner.scopes.get(threadId);
    }

    const owner = codexOwner ?? claudeOwner;

    if (scope) scopes.add(scope);

    if (owner)
      native.set(backgroundKey(task), { stop: () => owner.threads.stopTask(threadId, taskId), hasScope: !!scope });
  }

  return { scopes: [...scopes], native };
}

function backgroundKey({ threadId, item }: OpenBackgroundTask) {
  return `${threadId}/${item.itemId}`;
}

async function stopBackgroundForUpdate(ctx: HostContext, updateBackgroundGraceMs: number) {
  const { scopes, native } = scopeOfTasks(ctx, await openBackgroundTasks(ctx));
  const { runtime } = ctx.state.options;

  const request = ({ stop }: NativeTaskStop, timeoutMs: number) =>
    runtime.runPromise(stop().pipe(Effect.timeout(timeoutMs))).catch(() => {
      ctx.ops.log("Could not request a background task stop before update.");
    });

  const pendingNative = async (hasScope: boolean) =>
    (await openBackgroundTasks(ctx)).flatMap((task) => {
      const request = native.get(backgroundKey(task));

      return request?.hasScope === hasScope ? [request] : [];
    });

  // Provider-owned in-process tasks (for example a Claude subagent) use the harness's stop request.
  const stopping = [...native.values()].filter((task) => !task.hasScope);

  for (const task of stopping) void request(task, updateBackgroundGraceMs);

  const signal = async (value: "SIGTERM" | "SIGKILL") => {
    const sent = await Promise.allSettled(scopes.map((scope) => scope.signal(value)));

    if (sent.some((result) => result.status === "rejected"))
      ctx.ops.log(`Could not send ${value} to an owned background process before update.`);
  };

  try {
    await signal("SIGTERM");
    const deadline = performance.now() + updateBackgroundGraceMs;

    for (;;) {
      const live = await Promise.allSettled(scopes.map((scope) => scope.running()));
      const nativeStillOpen = stopping.length > 0 && (await pendingNative(false)).length > 0;

      if (!live.some((result) => result.status === "rejected" || result.value) && !nativeStillOpen) break;
      const remaining = deadline - performance.now();

      if (remaining <= 0) {
        await signal("SIGKILL");
        break;
      }

      await Effect.runPromise(Effect.sleep(Math.min(remaining, 250)));
    }

    // A harness can still own an opaque task whose process detached before our OS snapshot.
    await Promise.all((await pendingNative(true)).map((task) => request(task, 1_000)));
  } finally {
    for (const scope of scopes) scope.close();
  }
}
