import { expect, test, spyOn } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  DeviceArtifactCommandSchema,
  CommandResultSchema,
  HelloSchema,
  type GatewayMessage,
  type DeviceArtifactManifest,
  type WorkspaceCopyChunk,
} from "@canopy/contracts";
import { objectOf, parseObject, str } from "@canopy/domain/json";
import { AsyncChannel } from "@canopy/transport";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { WorkerConnection } from "../../apps/gateway/src/worker-link/connection.ts";
import { withDeviceArtifacts } from "../../apps/gateway/src/device-artifacts/index.ts";
import {
  detachDeviceArtifacts,
  deviceArtifactCommand,
  redactDeviceArtifactResult,
  resolveDeviceArtifactArgs,
} from "../../apps/worker/src/device-artifacts/index.ts";
import { deviceArtifactFixture as fixture } from "./support/device-artifact-worker.ts";

type Fixture = ReturnType<typeof fixture>;

async function sendFiles(
  f: Fixture,
  manifest: DeviceArtifactManifest,
  from: string,
  to: string,
  change: (chunks: WorkspaceCopyChunk[]) => WorkspaceCopyChunk[] = (chunks) => chunks,
) {
  const reads = manifest.entries
    .filter((e) => !e.directory && !e.symlink)
    .map((e) => ({
      token: from,
      path: e.path,
      maxBytes: Number(e.size),
    }));

  const { batch } = await f.op(from, { case: "readBatch", value: { token: from, reads } });

  if (!batch) throw new Error("Missing transfer frame");
  const chunks = change(batch.chunks.map((chunk) => ({ ...chunk, token: to })));
  await f.op(to, { case: "writeBatch", value: { token: to, chunks } });
}

test.skipIf(process.platform === "win32")(
  "a standalone app snapshot preserves executable mode and internal links on the device host",
  async () => {
    const f = fixture();
    const app = join(f.cwd, "Example.app");
    const framework = join(app, "Frameworks", "Example.framework");
    mkdirSync(join(framework, "Versions", "A"), { recursive: true });
    writeFileSync(join(framework, "Versions", "A", "Example"), "framework");
    symlinkSync("A", join(framework, "Versions", "Current"));
    symlinkSync("Versions/Current/Example", join(framework, "Example"));
    writeFileSync(join(app, "Info.plist"), "<plist/>");
    writeFileSync(join(app, "Example"), "approved-build");
    chmodSync(join(app, "Example"), 0o751);
    writeFileSync(join(app, "empty"), "");
    const source = crypto.randomUUID();
    const target = crypto.randomUUID();

    try {
      const { manifest } = await f.op(source, { case: "exportSource", value: "Example.app" });

      if (!manifest) throw new Error("Missing immutable export");
      writeFileSync(join(app, "Example"), "later-mutation");
      await f.op(target, { case: "receive", value: { manifest } });
      await sendFiles(f, manifest, source, target);
      await f.op(target, { case: "seal", value: true });
      const args = { appPath: "canopy-artifact:" + target };
      expect(() => resolveDeviceArtifactArgs(f.host, f.link, f.scope, "install", { appPath: app })).toThrow("prepared");
      expect(() =>
        resolveDeviceArtifactArgs(f.host, f.link, { ...f.scope, callId: crypto.randomUUID() }, "install", args),
      ).toThrow("prepared");

      const mapped = resolveDeviceArtifactArgs(f.host, f.link, f.scope, "install", args);
      const native = String(mapped["appPath"]);
      expect(readFileSync(join(native, "Example"), "utf8")).toBe("approved-build");
      expect(lstatSync(join(native, "Example")).mode & 0o777).toBe(0o751);
      expect(lstatSync(join(native, "empty")).size).toBe(0);
      expect(readlinkSync(join(native, "Frameworks", "Example.framework", "Example"))).toBe("Versions/Current/Example");
      expect(readFileSync(join(native, "Frameworks", "Example.framework", "Example"), "utf8")).toBe("framework");
      expect(() => resolveDeviceArtifactArgs(f.host, f.link, f.scope, "install", args)).toThrow("prepared");

      const other = await f.op(
        crypto.randomUUID(),
        { case: "receive", value: { manifest } },
        { ...f.scope, projectId: crypto.randomUUID(), callId: crypto.randomUUID() },
      );

      expect(other.cached).toBe(false);

      f.lease.abort();
      expect(existsSync(native)).toBe(false);
    } finally {
      await f.close();
    }
  },
);

test("source export uses its assignment pin and rejects traversal and linked build files", async () => {
  const f = fixture();
  const outside = join(f.dataDir, "unassigned.apk");
  writeFileSync(outside, "outside the thread");
  const exportPath = (path: string) => f.op(crypto.randomUUID(), { case: "exportSource", value: path });

  try {
    await expect(exportPath("../unassigned.apk")).rejects.toThrow();
    await expect(exportPath(outside)).rejects.toThrow();

    linkSync(outside, join(f.cwd, "linked.apk"));
    await expect(exportPath("linked.apk")).rejects.toThrow();
    renameSync(f.cwd, f.cwd + "-old");
    mkdirSync(f.cwd);
    writeFileSync(join(f.cwd, "fresh.apk"), "new directory");
    await expect(exportPath("fresh.apk")).rejects.toThrow();
  } finally {
    await f.close();
  }
});

test("invalid offset, frame hash, manifest digest or traversing paths cannot publish an executable handle", async () => {
  const f = fixture();
  writeFileSync(join(f.cwd, "example.apk"), "build data");
  const source = crypto.randomUUID();

  try {
    const { manifest } = await f.op(source, { case: "exportSource", value: "example.apk" });

    if (!manifest) throw new Error("Missing export");

    for (const change of [
      (chunks: WorkspaceCopyChunk[]) => chunks.map((c) => ({ ...c, offset: 1n })),
      (chunks: WorkspaceCopyChunk[]) => chunks.map((c) => ({ ...c, sha256: "0".repeat(64) })),
    ]) {
      const target = crypto.randomUUID();
      await f.op(target, { case: "receive", value: { manifest } });
      await expect(sendFiles(f, manifest, source, target, change)).rejects.toThrow("integrity");
      expect(() =>
        resolveDeviceArtifactArgs(f.host, f.link, f.scope, "install", { appPath: "canopy-artifact:" + target }),
      ).toThrow();
    }

    const target = crypto.randomUUID();
    await f.op(target, { case: "receive", value: { manifest: { ...manifest, sha256: "a".repeat(64) } } });
    await sendFiles(f, manifest, source, target);
    await expect(f.op(target, { case: "seal", value: true })).rejects.toThrow("integrity");
    await expect(
      f.op(crypto.randomUUID(), {
        case: "receive",
        value: {
          manifest: { ...manifest, entries: manifest.entries.map((e) => ({ ...e, path: "../escape.apk" })) },
        },
      }),
    ).rejects.toThrow();
    await expect(
      f.op(crypto.randomUUID(), {
        case: "receive",
        value: {
          manifest: { ...manifest, bytes: 1024n ** 3n + 1n },
        },
      }),
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
});

test("a damaged staged frame is rejected before the source sends any of its bytes", async () => {
  const f = fixture();
  const token = crypto.randomUUID();
  const length = 1024 ** 2;
  writeFileSync(join(f.cwd, "multi.apk"), Buffer.alloc(length + 33, 7));

  try {
    await f.op(token, { case: "exportSource", value: "multi.apk" });
    const area = join(f.dataDir, "device-artifacts");

    const entry = readdirSync(area, { recursive: true, encoding: "utf8" }).find((path) =>
      path.endsWith(join(token, "payload.apk")),
    );

    if (!entry) throw new Error("No private snapshot found");
    writeFileSync(join(area, entry), Buffer.alloc(length + 33, 8));
    await expect(
      f.op(token, {
        case: "readBatch",
        value: {
          token,
          reads: [{ token, path: "payload.apk", offset: 0n, maxBytes: length }],
        },
      }),
    ).rejects.toThrow("integrity");
  } finally {
    await f.close();
  }
});

test("a recording transfers only its private capture files and the stop call must own the original lease", async () => {
  const f = fixture();
  const startToken = crypto.randomUUID();
  const stopToken = crypto.randomUUID();
  const stop = { ...f.scope, callId: crypto.randomUUID() };

  try {
    await f.op(startToken, { case: "allocateOutput", value: "mp4" });

    const args = resolveDeviceArtifactArgs(f.host, f.link, f.scope, "record", {
      action: "start",
      path: "canopy-artifact:" + startToken,
    });

    const path = String(args["path"]);
    writeFileSync(path, "primary");
    writeFileSync(join(dirname(path), "capture.part-002.mp4"), "second part");
    writeFileSync(join(dirname(path), "capture.gesture-telemetry.json"), "[]");
    writeFileSync(join(dirname(path), "other-file"), "unrelated");

    const status = redactDeviceArtifactResult(
      f.host,
      f.link,
      { ...f.scope, name: "record" },
      JSON.stringify({ content: [{ type: "text", text: "sessionStateDir /private/daemon" }] }),
    );

    expect(status).not.toContain("/private/daemon");
    await expect(
      f.op(stopToken, { case: "claimRecording", value: true }, { ...stop, leaseId: crypto.randomUUID() }),
    ).rejects.toThrow();
    await f.op(stopToken, { case: "claimRecording", value: true }, stop);
    await f.op(startToken, { case: "release", value: true });
    expect(existsSync(path)).toBe(true);
    expect(resolveDeviceArtifactArgs(f.host, f.link, stop, "record", { action: "stop" })).toEqual({ action: "stop" });
    redactDeviceArtifactResult(f.host, f.link, { ...stop, name: "record" }, JSON.stringify({ content: [] }));
    const { manifest } = await f.op(stopToken, { case: "exportOutput", value: true }, stop);
    expect(manifest?.entries.map((e) => e.path)).toEqual([
      "capture.gesture-telemetry.json",
      "capture.mp4",
      "capture.part-002.mp4",
    ]);
    await detachDeviceArtifacts(f.host, f.link);
    expect(existsSync(path)).toBe(false);
    expect(() => redactDeviceArtifactResult(f.host, f.link, { ...stop, name: "record" }, status)).toThrow();
  } finally {
    await f.close();
  }
});

test("an install and a capture on one WorkerLink transfer no data frames and local snapshot tokens are call-bound", async () => {
  const f = fixture();
  const hello = create(HelloSchema, { attachmentsRoot: f.state.files.root, host: { os: process.platform } });
  const connection = new WorkerConnection(crypto.randomUUID(), hello, new AsyncChannel<GatewayMessage>());
  const frames: string[] = [];
  const localReceives: string[] = [];
  spyOn(connection, "sendCommand").mockImplementation(async (kind) => {
    if (kind.case !== "deviceArtifact") throw new Error("Unexpected device command");
    const command = create(DeviceArtifactCommandSchema, kind.value);
    const action = command.action;

    if (action.case === "readBatch" || action.case === "writeBatch") frames.push(action.case);

    if (action.case === "receive") localReceives.push(action.value.localSourceToken);
    const reply = await deviceArtifactCommand(f.host, command, f.link);

    return create(CommandResultSchema, { ok: true, ...reply });
  });

  const base = {
    ...f.scope,
    source: connection,
    target: connection,
    authorize: async () => {},
    signal: f.lease.signal,
  };

  const build = join(f.cwd, "local.apk");
  writeFileSync(build, "local build bytes");

  try {
    await withDeviceArtifacts({ ...base, name: "install", args: { appPath: build } }, async (args) => {
      const native = resolveDeviceArtifactArgs(f.host, f.link, base, "install", { appPath: str(args["appPath"]) });
      expect(readFileSync(String(native["appPath"]), "utf8")).toBe("local build bytes");

      return redactDeviceArtifactResult(f.host, f.link, { ...base, name: "install" }, JSON.stringify({ content: [] }));
    });
    const shot = { ...base, callId: crypto.randomUUID(), name: "screenshot", args: {} };

    const screenshot = await withDeviceArtifacts(shot, async (args) => {
      const native = resolveDeviceArtifactArgs(f.host, f.link, shot, "screenshot", { path: str(args["path"]) });
      writeFileSync(String(native["path"]), "private capture");

      return redactDeviceArtifactResult(f.host, f.link, shot, JSON.stringify({ content: [] }));
    });

    const response = parseObject(screenshot)["structuredContent"];
    expect(response).toBeDefined();
    const returned = objectOf(response);
    expect(readFileSync(str(returned["path"]), "utf8")).toBe("private capture");
    expect(frames).toEqual([]);
    expect(localReceives).toHaveLength(2);
    expect(localReceives.every(Boolean)).toBe(true);

    const source = crypto.randomUUID();
    const { manifest } = await f.op(source, { case: "exportSource", value: build });

    if (!manifest) throw new Error("Missing immutable export");
    const foreign = { ...f.scope, callId: crypto.randomUUID() };
    await expect(
      f.op(crypto.randomUUID(), { case: "receive", value: { manifest, localSourceToken: source } }, foreign),
    ).rejects.toThrow("safely");
    await expect(
      f.op(crypto.randomUUID(), {
        case: "receive",
        value: { manifest: { ...manifest, sha256: "a".repeat(64) }, localSourceToken: source },
      }),
    ).rejects.toThrow("belong");
  } finally {
    connection.close();
    await f.close();
  }
});
