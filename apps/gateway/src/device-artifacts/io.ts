import type { MessageInitShape } from "@bufbuild/protobuf";
import type { DeviceArtifactCommandSchema, DeviceArtifactManifest } from "@canopy/contracts";
import type { JsonValue } from "@canopy/domain/json";
import { COPY_FRAME_BYTES, copySafePath } from "@canopy/domain/workspace-copy";
import { DeviceRefusal } from "../remote-devices/errors.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { transferFiles } from "../workspace-copy/transfer.ts";

export interface ArtifactContext {
  source: WorkerConnection;
  target: WorkerConnection;
  threadId: string;
  turnId: string;
  leaseId: string;
  projectId: string;
  callId: string;
  name: string;
  args: Record<string, JsonValue>;
  signal: AbortSignal;
  authorize: () => Promise<void>;
}

interface Endpoint {
  connection: WorkerConnection;
  token: string;
}

type Action = NonNullable<MessageInitShape<typeof DeviceArtifactCommandSchema>["action"]>;

const incomplete = () =>
  new DeviceRefusal("The Device artifact transfer was incomplete or failed its integrity check.");

export function endpoint(connection: WorkerConnection): Endpoint {
  return { connection, token: crypto.randomUUID() };
}

export async function authorize(ctx: ArtifactContext) {
  ctx.signal.throwIfAborted();

  if (!ctx.source.isOpen || !ctx.target.isOpen)
    throw new DeviceRefusal("The Device connection closed during the transfer.");
  await ctx.authorize();
  ctx.signal.throwIfAborted();
}

export async function artifactCommand(ctx: ArtifactContext, end: Endpoint, action: Action) {
  const clean = action.case === "release";

  if (!clean) await authorize(ctx);
  const { threadId, turnId, callId, projectId, leaseId } = ctx;

  const reply = await end.connection.sendCommand(
    {
      case: "deviceArtifact",
      value: { threadId, turnId, callId, projectId, leaseId, token: end.token, action },
    },
    clean ? 3_000 : 120_000,
    undefined,
    undefined,
    undefined,
    clean ? undefined : ctx.signal,
  );

  if (!reply.ok || !reply.deviceArtifact) {
    if (action.case === "exportSource")
      throw new DeviceRefusal(
        "Choose an APK, AAB, IPA or .app in this thread's workspace or attachments, up to 1 GiB.",
      );

    if (action.case === "claimRecording")
      throw new DeviceRefusal("No recording is available on this device reservation.");
    throw incomplete();
  }

  return reply.deviceArtifact;
}

const media = (format: string, name: string) =>
  format === "png"
    ? name === "capture.png"
    : name === "capture.mp4" || /^capture\.part-\d{3}\.mp4$/.test(name) || name === "capture.gesture-telemetry.json";

function check(manifest: DeviceArtifactManifest, output: boolean) {
  const { entries, format } = manifest;
  const limit = 1024 ** 3;

  if (
    !/^[0-9a-f]{64}$/.test(manifest.sha256) ||
    !entries.length ||
    entries.length > (output ? 128 : 8192) ||
    !(output ? ["png", "mp4"] : ["apk", "aab", "ipa", "app"]).includes(format) ||
    manifest.bytes <= 0n ||
    manifest.bytes > BigInt(limit)
  )
    throw incomplete();
  let names = 0;
  let bytes = 0n;

  for (const e of entries) {
    names += Buffer.byteLength(e.path) + Buffer.byteLength(e.symlink);
    bytes += e.size;

    if (
      !copySafePath(e.path) ||
      bytes > manifest.bytes ||
      names > 1024 ** 2 ||
      (output && (e.directory || e.symlink || !media(format, e.path)))
    )
      throw incomplete();
  }

  if (bytes !== manifest.bytes || (output && !entries.some((e) => e.path === "capture." + format))) throw incomplete();
}

export async function copyArtifact(
  ctx: ArtifactContext,
  from: Endpoint,
  to: Endpoint,
  manifest: DeviceArtifactManifest | undefined,
  output: boolean,
) {
  if (!manifest) throw incomplete();
  check(manifest, output);
  const sameWorker = from.connection === to.connection;

  const received = await artifactCommand(ctx, to, {
    case: "receive",
    value: { output, manifest, ...(sameWorker && { localSourceToken: from.token }) },
  });

  if (sameWorker && !received.cached) throw incomplete();

  if (!received.cached) {
    // Parallel file lanes share only an in-flight grant read. The next frame always observes current access.
    let authorization: Promise<void> | undefined;

    const frames = {
      ...ctx,
      authorize: () =>
        (authorization ??= ctx.authorize().finally(() => {
          authorization = undefined;
        })),
    };

    const files = manifest.entries.filter((e) => !e.directory && !e.symlink);
    await transferFiles(
      { source: from.token, target: to.token },
      files,
      new Map(),
      {
        read: async (reads) => {
          const { batch } = await artifactCommand(frames, from, {
            case: "readBatch",
            value: { token: from.token, reads },
          });

          if (
            !batch ||
            batch.token !== from.token ||
            batch.chunks.length !== reads.length ||
            batch.chunks.some(
              (chunk, i) =>
                chunk.token !== from.token || chunk.unchanged || chunk.data.length > (reads[i]?.maxBytes ?? 0),
            ) ||
            batch.chunks.reduce((n, chunk) => n + chunk.data.length, 0) > COPY_FRAME_BYTES
          )
            throw incomplete();

          return batch;
        },
        write: async (chunks) => {
          await artifactCommand(frames, to, { case: "writeBatch", value: { token: to.token, chunks } });
        },
      },
      ctx.signal,
      () => {},
    );
  } else if (output && !sameWorker) throw incomplete();

  return artifactCommand(ctx, to, { case: "seal", value: true });
}
