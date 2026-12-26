import {
  maxResearchRounds,
  researchAssets,
  validResearchPath,
  type ResearchAsset,
  type ResearchFleet,
  type ResearchNode,
} from "@canopy/domain/autoresearch";
import { copySecret } from "@canopy/domain/workspace-copy";
import { Schema } from "effect";
import { researchTrials } from "../store/autoresearch-trials.ts";
import { assetStore, copyAssets, requireStored, type TransferProgress } from "./autoresearch-assets-transfer.ts";
import { researchStep, type ResearchState } from "./autoresearch-state.ts";
import { requireEvaluatorPlacement, requireResearchPlacement } from "./autoresearch-target.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

const uuid = Schema.is(Schema.String.check(Schema.isUUID()));
const decodeAssets = Schema.decodeSync(Schema.fromJsonString(researchAssets));

const decodeSelection = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({ index: Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: maxResearchRounds })) }),
  ),
);

const unavailable = () => new InvalidError("Choose saved files from this project on the same primary worker.");
const changed = () => new InvalidError("The input files changed. Validate the setup again before starting.");

export function checkPaths(paths: readonly string[]) {
  const entries = new Map<string, string>();

  for (const path of paths) {
    if (
      !validResearchPath(path) ||
      copySecret(path) ||
      /(?:^|\/)(?:thread-secrets|auth\.json|tokens?\.json)(?:$|\/)/i.test(path)
    )
      throw new InvalidError("Choose a relative path to a research file. Leave out credentials and private settings.");
    let prefix = "";

    // A shared directory must have identical spelling, including on case-sensitive workers.
    for (const part of path.split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      const key = prefix.toLowerCase();
      const existing = entries.get(key);

      if (existing !== undefined && (prefix === path || existing !== prefix))
        throw new InvalidError("Use distinct file paths. Keep the same capitalization for each directory.");
      entries.set(key, prefix === path ? "" : prefix);
    }
  }
}

function inputPaths(fleet: ResearchFleet) {
  return [...fleet.dataPaths, ...(fleet.reuse ?? []).map((ref) => ref.path)];
}

function pinnedInputs(fleet: ResearchFleet) {
  const paths = inputPaths(fleet);
  const inputs = fleet.inputs ?? [];

  if (inputs.length !== paths.length || inputs.some((input, i) => input.path !== paths[i])) throw changed();

  return inputs;
}

function checkOutputs(fleet: ResearchFleet, files: readonly ResearchAsset[]) {
  checkPaths(files.map((file) => file.path));

  if (files.some((file) => !fleet.outputPaths.includes(file.path)))
    throw new InvalidError("The worker returned an unexpected file. Check the requested output paths.");
}

// Neither a client-provided digest nor an arbitrary cache hit grants access to a file.
// The owner, source run and round determine the complete list available for reuse or restore.
async function savedFiles(core: GatewayCore, id: string, index: number, destination?: ResearchState) {
  if (!uuid(id) || id.toLowerCase() === destination?.run.id.toLowerCase()) throw unavailable();
  const { row, state } = await researchStep(core, id.toLowerCase());
  const { config } = state.run;
  const { fleet } = config;

  if (
    !fleet ||
    config.mode !== "measure" ||
    config.scenarioPath ||
    row.projectId !== config.projectId ||
    (destination && (row.projectId !== destination.run.config.projectId || state.workerId !== destination.workerId))
  )
    throw unavailable();

  if (index === -1) {
    const files = pinnedInputs(fleet);
    checkPaths(files.map((file) => file.path));

    return { state, files };
  }

  const { actions, options } = core[coreState];
  const [trial] = await actions.run(researchTrials(options.userId, row.id, [index]));

  if (!trial || trial.index !== index || trial.decision === "pending" || trial.pruned) throw unavailable();
  const files = trial.artifacts ?? [];
  checkOutputs(fleet, files);

  return { state, files };
}

export async function validateAssets(core: GatewayCore, state: ResearchState): Promise<readonly ResearchAsset[]> {
  const { config } = state.run;
  const { fleet } = config;

  if (!fleet) return [];
  const paths = inputPaths(fleet);

  if (!paths.length && !fleet.outputPaths.length) return [];

  if (config.mode !== "measure" || config.scenarioPath || !uuid(config.projectId)) throw unavailable();

  if (paths.length > 16) throw new InvalidError("Choose up to 16 input files, including saved files.");
  checkPaths(paths);
  checkPaths(fleet.outputPaths);
  const primary = assetStore(core, state);
  const saved = new Map<string, readonly ResearchAsset[]>();
  const reused: ResearchAsset[] = [];

  for (const { runId, index, path } of fleet.reuse ?? []) {
    const key = runId + "/" + index;
    const files = saved.get(key) ?? (await savedFiles(core, runId, index, state)).files;
    saved.set(key, files);
    const file = files.find((item) => item.path === path);

    if (!file) throw unavailable();
    reused.push(file);
  }

  for (const file of reused) await requireStored(primary, file);
  const inputs: ResearchAsset[] = [];

  for (const path of fleet.dataPaths) {
    // Each previous snapshot may have taken minutes. Check the workspace again before reading a new path.
    await requireResearchPlacement(core, state);
    const { digest, bytes } = await primary.send({ verb: "publish", path });
    inputs.push({ path, digest, bytes });
  }

  return [...inputs, ...reused];
}

export async function verifyAssets(core: GatewayCore, state: ResearchState): Promise<void> {
  const { fleet } = state.run.config;

  if (!fleet) return;
  const expected = pinnedInputs(fleet);
  const current = await validateAssets(core, state);

  if (current.some(({ digest, bytes }, i) => digest !== expected[i]?.digest || bytes !== expected[i]?.bytes))
    throw changed();
}

async function stores(
  core: GatewayCore,
  state: ResearchState,
  node: ResearchNode,
  rootPath: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const { config } = state.run;
  const { fleet } = config;

  if (!fleet || config.mode !== "measure" || config.scenarioPath) throw unavailable();
  await requireResearchPlacement(core, state);
  const primary = assetStore(core, state, state, signal);

  if (node.workerId === state.workerId) {
    if (node.workspaceId !== config.workspaceId || rootPath !== state.rootPath) throw unavailable();

    return { primary, worker: primary };
  }

  await requireEvaluatorPlacement(core, state, node, rootPath);
  const { workerId } = node;

  return { primary, worker: assetStore(core, state, { workerId, rootPath }, signal) };
}

export async function transferAssets(
  core: GatewayCore,
  state: ResearchState,
  node: ResearchNode,
  rootPath: string,
  signal: AbortSignal,
  progress: TransferProgress,
): Promise<void> {
  const { fleet } = state.run.config;
  const inputs = fleet ? pinnedInputs(fleet) : [];

  if (!inputs.length) return;
  const { primary, worker } = await stores(core, state, node, rootPath, signal);
  await copyAssets(core, primary, worker, inputs, signal, progress);
}

export async function collectAssets(
  core: GatewayCore,
  state: ResearchState,
  node: ResearchNode,
  rootPath: string,
  assetsJson: string,
  signal: AbortSignal,
  progress: TransferProgress,
): Promise<readonly ResearchAsset[]> {
  if (!assetsJson) return [];
  let files;

  try {
    if (assetsJson.length > 16 * 1024) throw unavailable();
    files = decodeAssets(assetsJson, { onExcessProperty: "error" });
  } catch {
    throw new InvalidError("The worker returned an invalid file list. Check the output files and retry.");
  }

  if (!files.length) return [];
  const { fleet } = state.run.config;

  if (!fleet) throw unavailable();
  checkOutputs(fleet, files);
  const { primary, worker } = await stores(core, state, node, rootPath, signal);

  if (worker !== primary) {
    for (const file of files) await requireStored(worker, file);
  }

  await copyAssets(core, worker, primary, files, signal, progress);

  return files;
}

export async function restoreAssets(core: GatewayCore, id: string, json: string): Promise<{ path: string }> {
  let selection;

  try {
    if (json.length > 1024) throw unavailable();
    selection = decodeSelection(json, { onExcessProperty: "error" });
  } catch {
    throw new InvalidError("Choose the input files or a completed round to restore.");
  }

  const { state, files } = await savedFiles(core, id, selection.index);

  if (!files.length) throw new InvalidError("This selection has no saved files. Choose another round or run.");
  const requestId = Bun.randomUUIDv7();
  const primary = assetStore(core, { ...state, requestId });

  for (const file of files) {
    await requireResearchPlacement(core, state);
    await primary.send({ verb: "restore", ...file });
  }

  return { path: ".canopy-research/" + requestId };
}
