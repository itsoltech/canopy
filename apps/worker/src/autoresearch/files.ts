import { constants, lstatSync } from "node:fs";
import { mkdir, open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ResearchEvaluation } from "@canopy/contracts";
import { isJsonObject, isNumber, isString, parseJson } from "@canopy/domain/json";

export const cacheBytes = 256 * 1024;
const invalid = () => new Error("Invalid evaluator output.");

export async function inputs(root: string, home: string, request: ResearchEvaluation, data?: string) {
  const candidate = join(root, "candidate.json");
  const artifacts = join(root, "artifacts");
  const cache = join(root, "cache");
  const options = { flag: "wx", mode: 0o600 };

  await mkdir(artifacts, { mode: 0o700 });
  await writeFile(candidate, request.candidateJson, options);

  if (request.shareCache && (request.cache.length || request.containerImage))
    await writeFile(cache, request.cache, options);

  if (!request.containerImage && request.evaluator.endsWith(".ts"))
    await writeFile(join(home, "bunfig.toml"), "", options);

  return {
    AUTORESEARCH_CANDIDATE_PATH: candidate,
    AUTORESEARCH_METRICS_PATH: join(root, "metrics.json"),
    AUTORESEARCH_EXPERIMENT_ID: request.experimentId,
    AUTORESEARCH_SEED: String(request.seed),
    AUTORESEARCH_ARTIFACT_DIR: artifacts,
    ...(data && { AUTORESEARCH_DATA_DIR: data }),
    AUTORESEARCH_STAGE: request.stage || "full",
    AUTORESEARCH_BUDGET_RATIO: String(request.budgetRatio || 1),
    AUTORESEARCH_REPETITION: String(request.repetition),
    ...(request.shareCache && { AUTORESEARCH_CACHE_PATH: cache }),
  };
}

// Reject links, pipes and devices before opening. Recheck identity on the descriptor, including on Windows.
async function readOutput(path: string, limit: number, optional = false) {
  const entry = lstatSync(path, { throwIfNoEntry: false });

  if (!entry && optional) return Buffer.alloc(0);

  if (!entry?.isFile() || entry.nlink !== 1 || entry.size > limit) throw invalid();
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(path, flags);

  try {
    const stat = await handle.stat();

    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.dev !== entry.dev ||
      stat.ino !== entry.ino ||
      stat.size !== entry.size
    )
      throw invalid();
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;

    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);

      if (!bytesRead) break;
      offset += bytesRead;
    }

    if (offset !== stat.size) throw invalid();

    return data.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

export async function outputs(paths: Awaited<ReturnType<typeof inputs>>) {
  // Leave room for escaped Unicode in an 8 KiB evidence string and for all 32 metric names.
  const bytes = await readOutput(paths.AUTORESEARCH_METRICS_PATH, 64 * 1024);
  const result = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

  if (!isJsonObject(result) || !isJsonObject(result["metrics"])) throw invalid();
  const { metrics, evidence = "" } = result;

  if (!isString(evidence) || Buffer.byteLength(evidence) > 8192) throw invalid();
  const entries = Object.entries(metrics);

  if (entries.length < 1 || entries.length > 32) throw invalid();

  for (const [name, value] of entries)
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(name) || !isNumber(value) || !Number.isFinite(value)) throw invalid();

  const cache = paths.AUTORESEARCH_CACHE_PATH
    ? await readOutput(paths.AUTORESEARCH_CACHE_PATH, cacheBytes, true)
    : new Uint8Array();

  return { metricsJson: JSON.stringify(metrics), evidence, cache };
}
