import { isAbsolute } from "node:path";
import type { ResearchEvaluation } from "@canopy/contracts";
import { allowedResearchFile, validResearchPath } from "@canopy/domain/autoresearch";
import { isJsonObject, parseJson } from "@canopy/domain/json";
import { cacheBytes } from "./files.ts";
import { commitId } from "./snapshot.ts";

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const image = /^[a-z\d][a-z\d._:/-]*(?:@sha256:[a-f\d]{64})?$/i;

function validEdits({ mutablePaths, protectedPaths, evaluator, files, containerImage }: ResearchEvaluation) {
  if ((mutablePaths.length || files.length) && !containerImage) return false;

  if (mutablePaths.length > 32 || protectedPaths.length > 32 || files.length > 32) return false;

  const paths = [...mutablePaths, ...protectedPaths];

  if (!paths.every(validResearchPath) || new Set(paths.map((path) => path.toLowerCase())).size !== paths.length)
    return false;

  if (mutablePaths.some((path) => path.toLowerCase() === evaluator.toLowerCase())) return false;
  const seen: string[] = [];
  let bytes = 0;

  for (const { path, content } of files) {
    const key = path.toLowerCase();
    bytes += Buffer.byteLength(content);

    if (seen.some((name) => name === key || name.startsWith(key + "/") || key.startsWith(name + "/"))) return false;

    if (bytes > 64 * 1024 || !content.isWellFormed() || content.includes("\0")) return false;

    if (!allowedResearchFile(path, mutablePaths, protectedPaths, evaluator)) return false;
    seen.push(key);
  }

  return true;
}

function validNative(request: ResearchEvaluation) {
  const { evaluator, revision, candidateJson, seed, cache, shareCache } = request;
  const { containerImage, evaluatorArgs, stage, budgetRatio, repetition } = request;

  if (Buffer.byteLength(candidateJson) > 16 * 1024) return false;
  const candidate = parseJson(request.preflight && !candidateJson ? "{}" : candidateJson);

  return (
    validResearchPath(evaluator) &&
    /\.(py|js|ts)$/.test(evaluator) &&
    isJsonObject(candidate) &&
    (revision ? commitId.test(revision) : Object.keys(candidate).length === 0) &&
    Number.isInteger(seed) &&
    seed >= 0 &&
    seed <= 0xffffffff &&
    cache.length <= cacheBytes &&
    (shareCache || !cache.length) &&
    (!containerImage || (containerImage.length <= 256 && image.test(containerImage))) &&
    evaluatorArgs.length <= 32 &&
    evaluatorArgs.every((arg) => arg.length > 0 && arg.length <= 512 && !/[\r\n\0]/.test(arg)) &&
    (!stage || /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(stage)) &&
    (!stage || stage === "full" ? budgetRatio === 0 || budgetRatio === 1 : budgetRatio > 0 && budgetRatio < 1) &&
    Number.isInteger(repetition) &&
    repetition >= 0 &&
    repetition < 16 &&
    validEdits(request)
  );
}

export function validEvaluation(request: ResearchEvaluation) {
  const { workspace, experimentId, timeoutSeconds, scenarioJson } = request;

  return (
    isAbsolute(workspace) &&
    !workspace.split(/[\\/]/).includes("..") &&
    uuid.test(experimentId) &&
    Number.isInteger(timeoutSeconds) &&
    timeoutSeconds >= 5 &&
    timeoutSeconds <= 1800 &&
    (Boolean(request.transferJson) ||
      (!request.transferChunk.length && (scenarioJson ? !request.assetsJson : validNative(request))))
  );
}
