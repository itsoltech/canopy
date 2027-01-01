import type { ResearchEvaluation } from "@canopy/contracts";
import {
  researchFiles,
  researchTransfer,
  validResearchPath,
  type ResearchFiles,
  type ResearchTransfer,
} from "@canopy/domain/autoresearch";
import { copySecret } from "@canopy/domain/workspace-copy";
import { Schema } from "effect";
import { CommandError } from "../runtime/host-types.ts";

export const chunkBytes = 512 * 1024;
export const maxAssetBytes = 16 * 1024 ** 3;
const decodeTransfer = Schema.decodeSync(Schema.fromJsonString(researchTransfer));
const decodeFiles = Schema.decodeSync(Schema.fromJsonString(researchFiles));

const invalid = () =>
  new CommandError("AUTORESEARCH_INVALID", "Check the selected research files and transfer settings.", false);

function validPath(path: string) {
  return (
    validResearchPath(path) &&
    !copySecret(path) &&
    !/(?:^|\/)(?:thread-secrets|auth\.json|tokens?\.json)(?:$|\/)/i.test(path)
  );
}

// Reject aliases even on a case-sensitive source. The next worker may use a different filesystem.
function validPaths(paths: readonly string[]) {
  const names = new Map<string, string>();

  for (const path of paths) {
    if (!validPath(path)) return false;
    let prefix = "";

    for (const part of path.split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      const key = prefix.toLowerCase();
      const value = prefix === path ? "" : prefix;

      if (names.has(key) && (!value || names.get(key) !== value)) return false;
      names.set(key, value);
    }
  }

  return true;
}

function standalone(request: ResearchEvaluation) {
  return !(
    request.scenarioJson ||
    request.assetsJson ||
    request.evaluator ||
    request.revision ||
    request.candidateJson ||
    request.cache.length ||
    request.shareCache ||
    request.seed ||
    request.preflight ||
    request.mutablePaths.length ||
    request.protectedPaths.length ||
    request.files.length ||
    request.containerImage ||
    request.evaluatorArgs.length ||
    request.stage ||
    request.budgetRatio ||
    request.repetition
  );
}

function validTransfer({ verb, path, digest, bytes, offset }: ResearchTransfer, length: number) {
  if (length > chunkBytes || (length && verb !== "write")) return false;

  if (verb === "publish" || verb === "restore") {
    if (!path || !validPath(path)) return false;
  } else if (path !== undefined) return false;

  if (verb !== "read" && verb !== "write" && offset !== undefined) return false;

  if (verb === "publish") return digest === undefined && bytes === undefined;

  if (!digest || bytes === undefined || (offset ?? 0) + length > bytes) return false;

  if (verb === "removeScenario") return bytes === 0;

  return verb !== "write" || bytes === 0 || length > 0;
}

export function parseTransfer(request: ResearchEvaluation) {
  try {
    if (!standalone(request) || request.transferJson.length > 4096) throw invalid();
    const operation = decodeTransfer(request.transferJson, { onExcessProperty: "error" });

    if (validTransfer(operation, request.transferChunk.length)) return operation;
  } catch {
    // Schema errors may contain private request data.
  }

  throw invalid();
}

export function parseAssets(request: ResearchEvaluation): ResearchFiles | undefined {
  if (!request.assetsJson) return;

  try {
    if (request.assetsJson.length > 32 * 1024) throw invalid();
    const files = decodeFiles(request.assetsJson, { onExcessProperty: "error" });

    if (
      validPaths(files.inputs.map((input) => input.path)) &&
      validPaths(files.outputPaths) &&
      (!files.outputPaths.length || !request.stage || request.stage === "full")
    )
      return files;
  } catch {
    // Keep file contents and paths out of failures.
  }

  throw invalid();
}
