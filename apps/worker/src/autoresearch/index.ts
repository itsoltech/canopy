import { lstat, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ResearchEvaluation } from "@canopy/contracts";
import { processGovernor, ProcessBusyError } from "@canopy/process-governor";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { CommandError, type CommandOutput } from "../runtime/host-types.ts";
import { captureOutputs, materializeData } from "./asset-evaluation.ts";
import { parseAssets, parseTransfer } from "./asset-request.ts";
import { executeTransfer, removeAsset } from "./asset-store.ts";
import { runContainer } from "./container.ts";
import { inputs, outputs } from "./files.ts";
import { evaluatorCommand, privateEnvironment, runEvaluator } from "./process.ts";
import { closeScenarios, executeScenario } from "./scenario.ts";
import { snapshot } from "./snapshot.ts";
import { validEvaluation } from "./validation.ts";

const failedSnapshot = () =>
  new CommandError(
    "AUTORESEARCH_SNAPSHOT_FAILED",
    "The worker could not prepare the committed project. Check the revision, evaluator path and project files.",
    false,
  );

async function evaluate(request: ResearchEvaluation, signal: AbortSignal, dataDir: string): Promise<CommandOutput> {
  signal.throwIfAborted();

  if (request.scenarioJson) return executeScenario(request, signal, dataDir);
  const assets = parseAssets(request);
  const container = Boolean(request.containerImage);
  const root = await mkdtemp(join(await realpath(tmpdir()), "canopy-autoresearch-"));
  const home = join(root, "home");
  const tree = join(root, "project");
  let failure = failedSnapshot();

  try {
    const original = await lstat(root);
    await mkdir(home, { mode: 0o700 });
    const env = privateEnvironment(home, await realpath(request.workspace));
    const revision = await snapshot(request, tree, env, signal);

    const data =
      !request.preflight && assets?.inputs.length
        ? await materializeData(dataDir, root, assets, container, signal)
        : undefined;

    const paths = request.preflight ? undefined : await inputs(root, home, request, data);
    failure = new CommandError(
      "AUTORESEARCH_EVALUATOR_FAILED",
      request.containerImage
        ? "Check Docker access, the installed Linux image and the evaluator runtime in the image."
        : "Check the evaluator and its runtime on the worker.",
      false,
    );
    const command = evaluatorCommand(request, tree, env, home);
    const start = performance.now();

    if (container) await runContainer(request, command, tree, home, env, paths, signal, assets?.outputPaths);
    else await runEvaluator(command, paths ? tree : home, { ...env, ...paths }, signal);

    if (!paths)
      return {
        researchEvaluation: {
          revision,
          durationMs: 0,
          metricsJson: "",
          evidence: "",
          cache: new Uint8Array(),
          scenarioJson: "",
        },
      };

    const durationMs = Math.round(performance.now() - start);
    failure = new CommandError(
      "AUTORESEARCH_INVALID_OUTPUT",
      "Check the evaluator’s metrics, evidence, cache and requested output files.",
      false,
    );
    const current = await lstat(root);

    if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino) throw failure;

    const measurement = await outputs(paths);
    const assetsJson = assets ? await captureOutputs(dataDir, root, assets, container, signal) : "";

    return { researchEvaluation: { revision, durationMs, ...measurement, assetsJson } };
  } catch {
    // No interpreter output, repository paths, raw errors or file contents in a WorkerLink failure.
    throw failure;
  } finally {
    await rm(root, { force: true, recursive: true, maxRetries: 3 });
  }
}

export class ResearchEvaluations {
  readonly #active = new Map<AbortController, Promise<CommandOutput>>();
  #closed = false;

  async execute(ctx: HostContext, link: GatewayLink | undefined, request: ResearchEvaluation) {
    const state = ctx.state;

    if (!link || link !== state.link || state.shuttingDown || state.closing || this.#closed)
      throw new CommandError("AUTORESEARCH_DISCONNECTED", "Reconnect the worker and retry.", false);

    if (state.options.fullAccess === false)
      throw new CommandError("FULL_ACCESS_DISABLED", "This worker does not allow full access.", false);

    if (state.updateDraining) throw new CommandError("WORKER_DRAINING", "The worker is updating.", false);

    if (!validEvaluation(request))
      throw new CommandError("AUTORESEARCH_INVALID", "Check the evaluator settings and candidate JSON.", false);

    const transfer = request.transferJson ? parseTransfer(request) : undefined;

    // Cleanup addresses only the worker's private store. The old checkout may already be gone.
    if (transfer?.verb === "remove") {
      if (this.#active.size)
        throw new CommandError("AUTORESEARCH_BUSY", "The worker is busy. Try again shortly.", false);

      return removeAsset(state.options.dataDir, transfer);
    }

    try {
      if (transfer?.verb !== "removeScenario") ctx.ops.checkCwd(request.workspace);
    } catch {
      throw failedSnapshot();
    }

    const controller = new AbortController();
    const timeout = AbortSignal.timeout(request.timeoutSeconds * 1000);
    const signal = AbortSignal.any([controller.signal, timeout]);

    const pending = processGovernor.run({ kind: "utility", signal }, () =>
      transfer
        ? executeTransfer(request, signal, state.options.dataDir, transfer)
        : evaluate(request, signal, state.options.dataDir),
    );

    this.#active.set(controller, pending);

    try {
      const result = await pending;
      signal.throwIfAborted();

      return result;
    } catch (error) {
      if (timeout.aborted)
        throw new CommandError("AUTORESEARCH_TIMEOUT", "The evaluation exceeded its time limit.", false);

      if (controller.signal.aborted)
        throw new CommandError("AUTORESEARCH_DISCONNECTED", "Reconnect the worker and retry.", false);

      if (error instanceof ProcessBusyError)
        throw new CommandError("AUTORESEARCH_BUSY", "The worker is busy. Try again shortly.", false);

      if (error instanceof CommandError) throw error;
      throw failedSnapshot();
    } finally {
      this.#active.delete(controller);
    }
  }

  async close(permanent: boolean) {
    this.#closed ||= permanent;

    for (const controller of this.#active.keys()) controller.abort();
    await Promise.all([Promise.allSettled(this.#active.values()), closeScenarios()]);
  }
}
