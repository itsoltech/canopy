import { once } from "node:events";
import type { ResearchMeasurement } from "@canopy/contracts";
import { researchTransferResult, type ResearchAsset, type ResearchTransfer } from "@canopy/domain/autoresearch";
import { Schema } from "effect";
import { WorkerQueryError } from "../errors.ts";
import type { ResearchState } from "./autoresearch-state.ts";
import { InvalidError } from "./core-context.ts";
import { coreWorkerQuery } from "./core-mentions.ts";
import type { GatewayCore } from "./core.ts";

const requiredCapability = "autoresearch_files_v1";
const chunkLimit = 512 * 1024;

// Even a small read can require rechecking a whole file after a worker restart.
const timeoutSeconds = 600;
const parseResult = Schema.decodeSync(Schema.fromJsonString(researchTransferResult));
const invalid = () => new InvalidError("The worker returned inconsistent file data. Check the worker and retry.");

const failed = () =>
  new InvalidError("The worker couldn’t transfer a research file. Check the files and available disk space.");

export type TransferProgress = (bytes: number, reused: number) => Promise<void>;

type Request = Omit<ResearchTransfer, "scope">;

type Store = ReturnType<typeof assetStore>;

function response(data: ResearchMeasurement | undefined, request: Request, sent: number) {
  if (
    !data ||
    data.transferJson.length > 1024 ||
    data.scenarioJson ||
    data.assetsJson ||
    data.revision ||
    data.metricsJson ||
    data.durationMs ||
    data.evidence ||
    data.cache.length
  )
    throw invalid();

  let result;

  try {
    result = parseResult(data.transferJson, { onExcessProperty: "error" });
  } catch {
    throw invalid();
  }

  const { bytes, digest, offset } = result;
  const { verb } = request;
  const chunk = data.transferChunk;

  if (
    (verb !== "publish" && (digest !== request.digest || bytes !== request.bytes)) ||
    offset > bytes ||
    (verb === "read" ? !chunk.length || chunk.length > chunkLimit : chunk.length > 0) ||
    (verb === "read" && offset !== (request.offset ?? 0) + chunk.length) ||
    (verb === "write" && offset !== (request.offset ?? 0) + sent) ||
    ((verb === "publish" || verb === "restore") && offset !== bytes)
  )
    throw invalid();

  return { ...result, chunk };
}

export function assetStore(
  core: GatewayCore,
  state: ResearchState,
  { workerId, rootPath }: Pick<ResearchState, "workerId" | "rootPath"> = state,
  signal?: AbortSignal,
) {
  const { projectId: scope } = state.run.config;
  const connection = core.link.connections.get(workerId);

  if (
    !connection?.isOpen ||
    ![requiredCapability, "full_access"].every((key) => connection.hello.capabilities.includes(key))
  )
    throw new InvalidError("Research files need an updated worker. Choose one with Full access enabled.");

  function checkConnection() {
    signal?.throwIfAborted();

    if (!connection?.isOpen || core.link.connections.get(workerId) !== connection)
      throw new InvalidError("The worker disconnected. Reconnect it and retry the file transfer.");
  }

  async function send(request: Request, transferChunk?: Uint8Array) {
    checkConnection();
    const transferJson = JSON.stringify({ ...request, scope });

    try {
      const result = await coreWorkerQuery(
        core,
        workerId,
        {
          case: "evaluateResearch",
          value: {
            workspace: rootPath,
            experimentId: state.requestId,
            timeoutSeconds,
            transferJson,
            ...(transferChunk && { transferChunk }),
          },
        },
        timeoutSeconds * 1000 + 15_000,
        { requiredCapability, signal },
      );

      checkConnection();

      return response(result.researchEvaluation, request, transferChunk?.length ?? 0);
    } catch (error) {
      if (!(error instanceof WorkerQueryError)) throw error;

      if (request.verb === "publish")
        throw new InvalidError("The worker couldn’t save an input file. Check the file path, size and permissions.");

      if (request.verb === "restore")
        throw new InvalidError(
          "The worker couldn’t restore a file. Check the workspace permissions and available disk space.",
        );

      if (request.verb === "write" && error.code === "AUTORESEARCH_TRANSFER") throw error;

      throw failed();
    }
  }

  return { workerId, scope, send };
}

async function writeChunk(target: Store, { digest, bytes }: ResearchAsset, offset: number, chunk: Uint8Array) {
  try {
    const written = await target.send({ verb: "write", digest, bytes, offset }, chunk);

    return written.offset;
  } catch (error) {
    if (!(error instanceof WorkerQueryError)) throw error;
    // A local evaluator can publish identical output between our probe and a write.
    // Only a fresh, complete digest match supersedes the rejected write.
    const current = await target.send({ verb: "probe", digest, bytes });

    if (current.offset !== bytes) throw failed();

    return;
  }
}

export async function requireStored(store: Store, { digest, bytes }: ResearchAsset) {
  const { offset } = await store.send({ verb: "probe", digest, bytes });

  if (offset !== bytes)
    throw new InvalidError(
      "The worker no longer has the complete file. Choose another file or validate the setup again.",
    );
}

// Two trials can produce identical files at the same time. Only one may advance a
// destination's partial file. The next caller probes again, even after cancellation.
const writers = new WeakMap<GatewayCore, Map<string, AbortSignal>>();

async function writeFile(core: GatewayCore, key: string, signal: AbortSignal, write: () => Promise<void>) {
  const active = writers.get(core) ?? new Map<string, AbortSignal>();
  writers.set(core, active);

  for (let other = active.get(key); other; other = active.get(key)) await once(other, "abort", { signal });
  signal.throwIfAborted();
  const lock = new AbortController();
  active.set(key, lock.signal);

  try {
    await write();
  } finally {
    active.delete(key);
    lock.abort();
  }
}

export async function copyAssets(
  core: GatewayCore,
  source: Store,
  target: Store,
  assets: readonly ResearchAsset[],
  signal: AbortSignal,
  progress: TransferProgress,
) {
  let transferred = 0;
  let reused = 0;

  for (const asset of assets) {
    const { digest, bytes } = asset;
    await writeFile(core, target.workerId + "/" + target.scope + "/" + digest, signal, async () => {
      const cached = await target.send({ verb: "probe", digest, bytes });

      if (cached.offset === bytes) {
        reused += bytes;
        await progress(transferred, reused);

        return;
      }

      if (source.workerId === target.workerId) throw invalid();
      let offset = Math.max(0, cached.offset);
      reused += offset;

      if (offset) await progress(transferred, reused);

      // The worker verifies the entire digest, including any resumed prefix, before
      // committing the last write. A missing empty file needs a zero-byte write.
      do {
        const chunk = bytes ? (await source.send({ verb: "read", digest, bytes, offset })).chunk : new Uint8Array();
        const next = await writeChunk(target, asset, offset, chunk);

        if (next === undefined) reused += bytes - offset;
        else transferred += chunk.length;
        offset = next ?? bytes;
        await progress(transferred, reused);
      } while (offset < bytes);
    });
  }
}
