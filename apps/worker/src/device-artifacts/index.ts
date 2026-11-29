import { create, equals, type MessageInitShape } from "@bufbuild/protobuf";
import { DeviceArtifactManifestSchema, DeviceArtifactReplySchema, type DeviceArtifactCommand } from "@canopy/contracts";
import { chmodSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import type { GatewayLink } from "../gateway-link/index.ts";
import { pinImageRoot } from "../images/export-root.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { ArtifactReader, ArtifactWriter } from "./frames.ts";
import { unpackIpa } from "./ipa.ts";
import { outputFormats, refused, rootName } from "./manifest.ts";
import { exportBuild, exportCapture, materializeSnapshot, publishCapture } from "./snapshot.ts";
import { artifactStore, assigned, cacheScope, type ArtifactSession, type DeviceArtifacts } from "./store.ts";

export { detachDeviceArtifacts, recoverDeviceArtifacts } from "./store.ts";

export { resolveDeviceArtifactArgs, redactDeviceArtifactResult } from "./native.ts";

type Reply = MessageInitShape<typeof DeviceArtifactReplySchema>;

async function seal(store: DeviceArtifacts, s: ArtifactSession): Promise<Reply> {
  const writer = s.writer;

  if (!writer || s.sealing) throw refused();
  s.sealing = true;
  writer.verify();
  const check = () => store.check(s);
  const format = writer.manifest.format;

  if (s.role === "publish") {
    const [, attachments] = assigned(store.ctx, s.scope);
    const dir = publishCapture(s.space, attachments, check);

    return { sourcePath: join(dir, rootName(format)) };
  }

  if (!s.cached) await store.cache.save(cacheScope(s.scope), writer, check);
  check();

  if (format === "ipa") {
    const native = join(s.dir, "native");
    mkdirSync(native, { mode: 0o700 });
    s.nativePath = await unpackIpa(join(s.space, rootName(format)), native, s.controller.signal);
  } else {
    // Materialize links only after every file has passed integrity checks. No future write can traverse one.
    for (const e of writer.manifest.entries) {
      const path = join(s.space, e.path);

      if (e.symlink) symlinkSync(e.symlink, path);
      else if (!e.directory) chmodSync(path, e.mode);
    }

    for (const e of writer.manifest.entries.toReversed()) if (e.directory) chmodSync(join(s.space, e.path), e.mode);
    s.nativePath = join(s.space, rootName(format));
  }

  return {};
}

async function run(store: DeviceArtifacts, command: DeviceArtifactCommand): Promise<Reply> {
  const { action } = command;
  const known = store.find(command);

  if (action.case === "release" && action.value) {
    if (known) await store.release(known);

    return {};
  }

  switch (action.case) {
    case "exportSource": {
      const s = store.start(command, "export");

      return store.work(s, async () => {
        const snapshot = await exportBuild(assigned(store.ctx, s.scope), action.value, s.space, () => store.check(s));
        s.reader = new ArtifactReader(s.space, snapshot);

        return { manifest: snapshot.manifest };
      });
    }

    case "receive": {
      const { manifest, output, localSourceToken } = action.value;

      if (!manifest) throw refused();
      const s = store.start(command, output ? "publish" : "input");

      return store.work(s, async () => {
        const writer = new ArtifactWriter(s.space, manifest, output);
        s.format = manifest.format;

        if (localSourceToken) {
          const source = store.find({ ...command, token: localSourceToken });

          if (
            !source?.reader ||
            source.role !== (output ? "capture" : "export") ||
            !equals(DeviceArtifactManifestSchema, source.reader.snapshot.manifest, manifest)
          )
            throw refused("The requested local Device file does not belong to this operation.");
          await store.work(source, () =>
            materializeSnapshot(source.space, writer, () => {
              store.check(s);
              store.check(source);
            }),
          );
          s.cached = true;
        } else s.cached = !output && (await store.cache.restore(cacheScope(s.scope), writer, () => store.check(s)));
        s.writer = writer;

        return { cached: s.cached };
      });
    }

    case "allocateOutput": {
      if (!outputFormats.has(action.value) || (action.value === "mp4" && store.recording(command)))
        throw refused("Another recording is active on this Device reservation.");
      const s = store.start(command, "capture");

      return store.work(s, () => {
        s.format = action.value;
        const native = join(s.dir, "native");
        mkdirSync(native, { mode: 0o700 });
        s.nativePath = join(native, rootName(s.format));

        return {};
      });
    }

    case "claimRecording": {
      if (!action.value) throw refused();
      store.claim(command);

      return {};
    }

    default:
      break;
  }

  if (!known) throw refused("The Device artifact transfer expired.");

  return store.work(known, async () => {
    switch (action.case) {
      case "readBatch":
        if (!known.reader) throw refused();

        return { batch: known.reader.read(known.token, action.value) };
      case "writeBatch":
        if (!known.writer || known.sealing || known.cached) throw refused();
        known.writer.write(known.token, action.value);

        return {};
      case "seal":
        if (!action.value) throw refused();

        return seal(store, known);
      case "exportOutput": {
        if (
          !action.value ||
          known.role !== "capture" ||
          !known.completed ||
          known.reader ||
          known.sealing ||
          (known.format === "mp4" && !known.stopping)
        )
          throw refused();
        known.sealing = true;
        const pin = pinImageRoot(join(known.dir, "native"));
        const snapshot = await exportCapture(pin, known.format, known.space, () => store.check(known));
        known.reader = new ArtifactReader(known.space, snapshot);

        return { manifest: snapshot.manifest };
      }

      default:
        throw refused();
    }
  });
}

export async function deviceArtifactCommand(ctx: HostContext, command: DeviceArtifactCommand, link: GatewayLink) {
  try {
    return { deviceArtifact: create(DeviceArtifactReplySchema, await run(artifactStore(ctx, link), command)) };
  } catch (error) {
    // OS, archive and native errors may contain private host paths.
    if (error instanceof Error && "code" in error && error.code === "DEVICE_ARTIFACT_REFUSED") throw error;
    throw refused();
  }
}
