import { FILE_PREVIEW_BYTES, type WorkspaceFileTarget } from "@canopy/domain/workspace-file";
import type { Resource } from "./scene/types.ts";
// oxlint-disable-next-line import/default -- Vite creates the default worker constructor for ?worker imports.
import MeshWorker from "./model.worker.ts?worker";
import type { ui } from "@canopy/contracts";
import { geometryBytes, type StaticFormat, type Geometry, type ModelSource, type PreviewReply } from "./geometry.ts";

export type ModelTarget = WorkspaceFileTarget | ui.Attachment;

export type ModelFile = Pick<ui.ThreadFile, "size" | "sha256"> & { readResource?: Resource } & Partial<
    Pick<ui.ThreadFile, "relativePath" | "modelRevision" | "modifiedMs" | "content" | "truncated" | "binary">
  >;

// Only the most recent, modest preview can stay warm across source/tab switches.
// Closing the file releases the weak key. Never persist model bytes or parsed geometry.
type PreviewData = Geometry | Uint8Array<ArrayBuffer>;

let cache = new WeakMap<ModelTarget, { revision: string; data: PreviewData }>();
let recent: WeakRef<WorkspaceFileTarget> | undefined;

export function cachedModel(target: ModelTarget, file: ModelFile) {
  const revision = file.modelRevision || file.sha256;
  const cached = cache.get(target);

  if (revision && cached?.revision === revision) return cached.data;

  // The message and the tab have distinct keys. Only share after a fresh, authorized
  // read confirms the worker's revision, which includes the resolved path and root.
  if (!file.modelRevision || !("threadId" in target)) return;
  const last = recent?.deref();

  if (!last || last.threadId !== target.threadId || last.path !== target.path) return;
  const match = cache.get(last);

  if (match?.revision !== file.modelRevision) return;
  cache.set(target, match);
  recent = new WeakRef(target);

  return match.data;
}

export function rememberModel(target: ModelTarget, file: ModelFile, data: PreviewData) {
  cache = new WeakMap();
  recent = undefined;
  const bytes = data instanceof Uint8Array ? data.byteLength : geometryBytes(data);
  const revision = file.modelRevision || file.sha256;

  if (!revision || bytes > 16 * 1024 * 1024) return;

  cache.set(target, { revision, data });

  if (file.modelRevision && "threadId" in target) recent = new WeakRef(target);
}

export function cachedModelSource(target: ModelTarget, file: ModelFile) {
  const data = cachedModel(target, file);

  if (!(data instanceof Uint8Array)) return data?.sourceText;

  return new TextDecoder().decode(data.subarray(0, FILE_PREVIEW_BYTES), { stream: data.length > FILE_PREVIEW_BYTES });
}

export function loadModel(
  target: ModelTarget,
  file: ModelFile,
  src: string,
  format: StaticFormat,
  draft: string | undefined,
  signal: AbortSignal,
): Promise<PreviewReply> {
  const cached = draft === undefined && cachedModel(target, file);

  if (cached && !(cached instanceof Uint8Array)) return Promise.resolve(cached);

  const bytes =
    draft !== undefined
      ? new TextEncoder().encode(draft)
      : !file.truncated && file.content?.length === Number(file.size)
        ? file.content
        : undefined;

  const source: ModelSource = {
    format,
    size: Number(file.size),
    src,
    revision: file.modelRevision ?? "",
    sourceLimit: !bytes && !file.binary && file.modelRevision ? FILE_PREVIEW_BYTES : 0,
    ...(bytes && { bytes }),
  };

  return new Promise((resolve) => {
    const worker = new MeshWorker();
    const timer = setTimeout(() => finish({ error: "transfer" }), 90_000);
    const cancel = () => finish({ error: "transfer" });

    function finish(reply: PreviewReply) {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
      resolve(reply);
    }

    worker.onmessage = ({ data }: MessageEvent<PreviewReply>) => {
      if (draft === undefined && "positions" in data && !signal.aborted) rememberModel(target, file, data);
      finish(data);
    };

    worker.onerror = () => finish({ error: "invalid" });
    signal.addEventListener("abort", cancel, { once: true });

    // The local WebView owns a fresh model buffer. The web editor still needs its source bytes.
    if (file.readResource && bytes?.buffer instanceof ArrayBuffer) worker.postMessage(source, [bytes.buffer]);
    else worker.postMessage(source);
  });
}
