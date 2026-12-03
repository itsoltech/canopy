import type { GitRefs, ui } from "@canopy/contracts";
import { probeImportDirectory, type ProbedProject } from "../core/core-add-project.ts";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { queryWorktrees } from "../worktrees/discovery.ts";

/**
 * What the worker said about directories and worktrees an import plan uses. The plan runs in one transaction and
 * never waits on the worker there: it records each answer it lacks and ends with MissingWorkerAnswers. The worker is
 * asked outside the transaction, and the plan runs again.
 */
export class WorkerAnswers {
  readonly #core: GatewayCore;
  readonly #directories = new Map<string, ProbedProject>();
  readonly #worktrees = new Map<string, { refs: GitRefs | undefined }>();
  readonly #missing = new Map<string, () => Promise<void>>();

  constructor(core: GatewayCore) {
    this.#core = core;
  }

  directory(workerId: string, directory: string, sourceName?: string): ProbedProject | undefined {
    const key = JSON.stringify([workerId, directory, sourceName ?? null]);
    const known = this.#directories.get(key);

    if (!known)
      this.#missing.set(`directory:${key}`, async () => {
        this.#directories.set(key, await probeImportDirectory(this.#core, workerId, directory, sourceName));
      });

    return known;
  }

  worktrees(workspace: ui.Workspace, knownPaths: readonly string[]): { refs: GitRefs | undefined } | undefined {
    const key = JSON.stringify([workspace.workerId, workspace.rootPath, knownPaths]);
    const known = this.#worktrees.get(key);

    if (!known)
      this.#missing.set(`worktrees:${key}`, async () => {
        // The import plan can represent unavailable worktree information.
        const refs = await queryWorktrees(this.#core, workspace, knownPaths, true).catch(() => undefined);
        this.#worktrees.set(key, { refs });
      });

    return known;
  }

  /** Ends a planning attempt that lacked an answer. */
  complete(): void {
    if (this.#missing.size === 0) return;
    const asks = [...this.#missing.values()];
    this.#missing.clear();

    throw new MissingWorkerAnswers(asks);
  }
}

export class MissingWorkerAnswers extends Error {
  readonly #asks: readonly (() => Promise<void>)[];

  constructor(asks: readonly (() => Promise<void>)[]) {
    super("The import plan needs answers from the worker.");
    this.#asks = asks;
  }

  async ask(): Promise<void> {
    for (const ask of this.#asks) await ask();
  }
}

/**
 * Runs a plan in one transaction. A plan that lacked worker answers is rolled back, the worker is asked outside the
 * transaction, and the plan runs again. Each retry has at least one more answer, so it ends. Call it outside any
 * transaction: inside one, the retry would ask the worker with that transaction still open.
 */
export async function planWithWorkerAnswers<A>(
  core: GatewayCore,
  plan: (answers: WorkerAnswers) => Promise<A>,
  answers = new WorkerAnswers(core),
): Promise<A> {
  try {
    return await core[coreState].actions.transaction(() => plan(answers));
  } catch (cause) {
    if (!(cause instanceof MissingWorkerAnswers)) throw cause;
    await cause.ask();

    return planWithWorkerAnswers(core, plan, answers);
  }
}
