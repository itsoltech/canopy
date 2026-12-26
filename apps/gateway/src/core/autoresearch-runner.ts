import { agentThread, checkThread, sendTurn } from "./autoresearch-agents.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { WorkerQueryError } from "../errors.ts";
import { researchTrials } from "../store/autoresearch-trials.ts";
import { runningResearch, researchReply } from "../store/autoresearch-work.ts";
import { ownerModuleEnabled } from "../store/module-access.ts";
import { requireResearchPlacement, researchTarget } from "./autoresearch-target.ts";
import { applyLimits, withTurnUsage } from "./autoresearch-limits.ts";
import { agentResult, proposedParent } from "./autoresearch-results.ts";
import { researchStep, saveStep, type ResearchState, type ResearchStep } from "./autoresearch-state.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { archiveResearch } from "./autoresearch-lifecycle.ts";
import { cleanResearchFiles, withResearchFiles } from "./autoresearch-cleanup.ts";
import { cleanResearchWorktrees } from "./autoresearch-worktrees.ts";
import { runBatch } from "./autoresearch-batch.ts";
import { releasePools } from "./autoresearch-pool.ts";
import { proposing, reserveRound } from "./autoresearch-dispatch.ts";
import { measure } from "./autoresearch-evaluation.ts";
import { advanceScenario } from "./autoresearch-scenario.ts";
import type { GatewayCore } from "./core.ts";

async function readTurn(core: GatewayCore, state: ResearchState) {
  const { actions, options } = core[coreState];
  const id = agentThread(state);
  const reply = await actions.run(researchReply(options.userId, id, state.requestId));

  if (reply.status === "running" || reply.status === "queued" || reply.status === "waiting") return;

  if (reply.status !== "completed")
    throw new InvalidError("The research turn didn’t finish. Open the thread to check what happened.");
  await checkThread(core, state, id);

  let used = await withTurnUsage(core, state, id);
  const { run } = used;
  const parent = run.phase === "research" && !run.implementing ? proposedParent(reply.text) : undefined;

  if (parent && parent <= run.round && !run.trials.some((t) => t.index === parent)) {
    const missing = await actions.run(researchTrials(options.userId, run.id, [parent]));
    const trials = [...run.trials, ...missing].sort((a, b) => a.index - b.index);
    used = { ...used, run: { ...run, trials } };
  }

  try {
    return reserveRound(used, agentResult(proposing(used), reply.text));
  } catch (error) {
    if (!(error instanceof InvalidError)) throw error;

    return { ...used, run: { ...used.run, status: "failed" as const, error: reason(error) } };
  }
}

const workerFailures = new Map([
  ["AUTORESEARCH_SNAPSHOT_FAILED", "Couldn’t prepare the project. Check the commit, evaluator path and project size."],
  ["AUTORESEARCH_EVALUATOR_FAILED", "The evaluator failed. Check the script and its runtime on the worker."],
  ["AUTORESEARCH_INVALID_OUTPUT", "Couldn’t read the result. Check the evaluator’s metrics, evidence and cache size."],
  ["AUTORESEARCH_DISCONNECTED", "The worker disconnected. Check the last measurement before starting another run."],
  ["AUTORESEARCH_BUSY", "The worker is busy. Wait for other jobs to finish and try again."],
  ["WORKER_MEMORY_PRESSURE", "The worker is low on memory. Free up memory or choose another worker."],
  ["WORKER_DRAINING", "The worker is updating. Try again after the update."],
  ["FULL_ACCESS_DISABLED", "The evaluator needs Full access. Choose a worker that allows it."],
]);

function reason(error: InvalidError | undefined) {
  if (error instanceof WorkerQueryError)
    return error.code.includes("TIMEOUT")
      ? "The evaluator reached its time limit. Check the script or increase the limit."
      : (workerFailures.get(error.code) ??
          "The worker couldn’t measure this trial. Check the evaluator and its output.");

  if (error instanceof InvalidError && !/\bjson\b|[{}]/i.test(error.message)) return error.message.slice(0, 500);

  return "Canopy couldn’t finish this step. Check the worker and research thread before starting another run.";
}

// Pause and stop serialize with admission. Only turns have replay receipts, so mark a measurement
// before contacting the worker. An interrupted measurement must never run twice.
async function claimStep(core: GatewayCore, { row, state }: ResearchStep, evaluation: boolean) {
  const { actions, options } = core[coreState];

  return actions.transaction(async () => {
    const current = await researchStep(core, row.id);

    if (current.row.revision !== row.revision || current.row.status !== "running") return false;

    if (!(await actions.run(ownerModuleEnabled(options.userId, "threads")))) return false;

    await requireResearchPlacement(core, state);

    if (evaluation) await saveStep(core, row, { ...state, sent: true });

    return true;
  });
}

// Controls may change while a worker is busy. Keep a pause, ignore a stopped run and reject stale steps.
async function commit(core: GatewayCore, state: ResearchState, next: ResearchState, cache?: Uint8Array) {
  await core[coreState].actions.transaction(async () => {
    const current = await researchStep(core, state.run.id);
    const { status } = current.state.run;

    if (current.state.requestId !== state.requestId || (status !== "running" && status !== "paused")) return;
    const additions = current.state.run.queuedHypotheses?.slice(state.run.queuedHypotheses?.length ?? 0);

    const run = {
      ...next.run,
      ...(next.run.status === "running" && { status }),
      ...(additions?.length && { queuedHypotheses: [...(next.run.queuedHypotheses ?? []), ...additions] }),
    };

    const trial = run.trials.at(-1);
    const changed = trial !== state.run.trials.at(-1) ? trial : undefined;
    await saveStep(core, current.row, applyLimits({ ...next, run }, Date.now()), cache, changed);
  });
}

async function advance(core: GatewayCore, id: string, signal: AbortSignal) {
  const step = await researchStep(core, id, true);
  const { state } = step;
  const { run } = state;

  if (run.status !== "running" || signal.aborted) return;

  if (run.config.scenarioPath) return advanceScenario(core, id, signal);
  const evaluation = run.phase === "baseline" || run.phase === "measure";

  try {
    if (evaluation && run.config.fleet && state.sent)
      return await withResearchFiles(core, () => runBatch(core, step, signal, reason));

    if (state.sent) {
      if (evaluation)
        throw new InvalidError(
          "Canopy lost the measurement before saving it. Check the worker before starting another run.",
        );
      const next = await readTurn(core, state);

      if (next) await commit(core, state, next);

      return;
    }

    const limited = applyLimits(state, Date.now());

    if (limited !== state) return await commit(core, state, limited);

    // After a restart a worker may not have reconnected yet.
    if (!core.link.connections.get(state.workerId)?.isOpen) {
      await requireResearchPlacement(core, state);

      return;
    }

    await researchTarget(core, run.config, state);
    const threadId = agentThread(state);

    if (threadId) await checkThread(core, state, threadId);

    if (evaluation && run.config.fleet)
      return await withResearchFiles(core, () => runBatch(core, step, signal, reason));

    if (signal.aborted || !(await claimStep(core, step, evaluation))) return;
    signal.throwIfAborted();

    if (evaluation) {
      const { next, cache } = await measure(core, step, signal);
      await commit(core, state, next, cache);
    } else {
      const sent = await sendTurn(core, proposing(state));
      await commit(core, state, { ...sent, run: { ...sent.run, round: run.round } });
    }
  } catch (error) {
    if (signal.aborted && (!evaluation || run.config.fleet)) return;
    await commit(core, state, {
      ...state,
      run: { ...run, status: "failed", error: reason(error instanceof InvalidError ? error : undefined) },
    });
  }
}

export class AutoresearchRunner {
  #timer: ReturnType<typeof setInterval> | undefined;
  #cursor = "";
  #cleanup: Promise<void> | undefined;
  #stop = new AbortController();
  readonly #jobs = new Map<string, Promise<void>>();
  constructor(private readonly core: GatewayCore) {}

  start() {
    if (this.#timer) return;
    this.#stop = new AbortController();
    this.#timer = detachDatabaseScope(() =>
      setInterval(() => {
        void this.tick().catch(() =>
          this.core[coreState].options.log?.("Couldn’t check research runs. Retrying shortly."),
        );
      }, 3000),
    );
  }

  async stop() {
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#stop.abort();
    await Promise.allSettled([...this.#jobs.values(), this.#cleanup]);
  }

  busy(id: string) {
    return this.#jobs.has(id.toLowerCase());
  }

  async #maintain(signal: AbortSignal) {
    await releasePools(this.core);
    this.#cursor = await archiveResearch(this.core, this.#cursor);

    if (signal.aborted) return;
    await Promise.all([
      cleanResearchFiles(this.core, signal).catch(() =>
        this.core[coreState].options.log?.("Couldn’t remove research files. Retrying shortly."),
      ),
      cleanResearchWorktrees(this.core, signal).catch(() =>
        this.core[coreState].options.log?.("Couldn’t remove research worktrees. Retrying shortly."),
      ),
    ]);
  }

  async tick() {
    const { actions, options } = this.core[coreState];
    const { signal } = this.#stop;

    if (signal.aborted || options.relocation?.draining || this.core.updates.draining) return;

    if (!this.#cleanup) {
      this.#cleanup = this.#maintain(signal)
        .catch(() => options.log?.("Couldn’t check finished research runs. Retrying shortly."))
        .finally(() => {
          this.#cleanup = undefined;
        });
    }

    const jobs = [this.#cleanup];
    const runs = await actions.run(runningResearch(options.userId));

    if (!runs.length || !(await actions.run(ownerModuleEnabled(options.userId, "threads")))) return this.#cleanup;

    for (const { id } of runs) {
      if (signal.aborted || options.relocation?.draining || this.core.updates.draining) break;

      if (this.#jobs.has(id)) continue;
      const job = advance(this.core, id, signal).finally(() => this.#jobs.delete(id));
      this.#jobs.set(id, job);
      jobs.push(job);
    }

    await Promise.all(jobs);
  }
}
