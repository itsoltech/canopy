import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, open, realpath, rename, rm, type FileHandle } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { CliInstallMethod } from "@canopy/contracts";
import { isAcpUpdate } from "@canopy/domain/acp-agent-versions";
import { unpackBinary } from "../acp-registry/archive.ts";
import { releaseBinary } from "../acp-registry/curated.ts";
import { openDownload, type RegistryDownload } from "../acp-registry/download.ts";
import { registryHost } from "../acp-registry/host.ts";
import { downloadBinary } from "../acp-registry/install.ts";
import type { Distribution } from "../acp-registry/manifest.ts";
import type { NativeAcpRegistry, NativeAcpTool } from "./acp-native.ts";
import { compiledHeader } from "./antigravity-install.ts";
import type { CliProbe } from "./discovery.ts";

type BinaryId = "oh-my-pi" | "vercel-fx";

type Binary = Extract<Distribution, { kind: "binary" }>;

const versions = new Map<string, Promise<string | undefined>>();

// OMP's compiled Bun argv lives near the end, fx's HTTP user agent in its constant data.
async function readVersion(id: BinaryId, fd: FileHandle, platform: NodeJS.Platform, length: number) {
  const magic = Buffer.alloc(4);
  await fd.read(magic, 0, 4, 0);

  if (!compiledHeader(magic, platform)) return;
  const limit = Math.min(length, 8 * 1024 * 1024);
  const block = Buffer.alloc(Math.min(limit, 256 * 1024));
  const start = id === "oh-my-pi" ? length - limit : 0;
  const signature = id === "oh-my-pi" ? "---- Bun! ----" : "https://releases.fx.sh";
  // oxlint-disable-next-line no-control-regex -- Both compiled programs store their versioned HTTP user agent as a NUL-terminated string.
  const pattern = id === "oh-my-pi" ? /--user-agent=omp\/(\d+\.\d+\.\d+)\x00/ : /\x00fx\/(\d+\.\d+\.\d+)\x00/;
  let found = false;
  let version: string | undefined;
  let tail = "";

  for (let position = start; position < start + limit;) {
    const { bytesRead } = await fd.read(block, 0, Math.min(block.length, start + limit - position), position);

    if (!bytesRead) break;
    const text = tail + block.toString("latin1", 0, bytesRead);
    found ||= text.includes(signature);
    version ??= pattern.exec(text)?.[1];

    if (found && version) return version;
    tail = text.slice(-128);
    position += bytesRead;
  }

  return undefined;
}

/** Share an offline inspection across profiles using the same revision. Never launch a program to identify it. */
async function binaryVersion(id: BinaryId, path: string, platform: NodeJS.Platform) {
  const fd = await open(path, "r");

  try {
    const file = await fd.stat({ bigint: true });

    if (!file.isFile() || file.size > 768n * 1024n ** 2n) return;
    const revision = [file.dev, file.ino, file.ctimeNs, file.mtimeNs, file.size].join("/");
    const key = [id, platform, path, revision].join(":");
    let reading = versions.get(key);

    if (!reading) {
      if (versions.size >= 64) versions.clear();
      reading = readVersion(id, fd, platform, Number(file.size));
      versions.set(key, reading);
    }

    const version = await reading;

    if (version) return { version, revision, mode: Number(file.mode & 0o777n) };

    return undefined;
  } finally {
    await fd.close();
  }
}

async function digest(path: string, signal: AbortSignal) {
  const hash = createHash("sha256");

  for await (const bytes of createReadStream(path, { signal })) hash.update(bytes);

  return hash.digest("hex");
}

async function stageBinary(
  dist: Binary,
  directory: string,
  target: string,
  get: RegistryDownload,
  signal: AbortSignal,
) {
  await mkdir(directory, { mode: 0o700 });
  const archive = join(directory, ".download");
  await downloadBinary(dist, archive, get, signal);
  const command = await unpackBinary(dist, archive, directory, target, signal);

  return join(directory, command);
}

function nativeDirectory(id: BinaryId, probe: CliProbe) {
  const configured = probe.env?.[id === "oh-my-pi" ? "PI_INSTALL_DIR" : "FX_INSTALL_DIR"];

  if (configured) return isAbsolute(configured) ? configured : undefined;

  if (probe.platform === "win32")
    return id === "oh-my-pi" && probe.env?.["LOCALAPPDATA"] ? join(probe.env["LOCALAPPDATA"], "omp") : undefined;

  return join(probe.home, ".local", "bin");
}

export async function nativeBinaryTool(
  id: BinaryId,
  exe: string,
  resolved: string,
  probe: CliProbe,
  registry: NativeAcpRegistry,
): Promise<NativeAcpTool | undefined> {
  const initial = await binaryVersion(id, resolved, probe.platform).catch(() => undefined);
  const target = (registry.host ?? registryHost)().target;
  const get = registry.open ?? openDownload;

  if (!initial || !target) return;

  const read = async (signal: AbortSignal, version: string) => {
    const result = await releaseBinary(id, target, get, signal, version);

    if (!result?.dist.sha256) throw new Error("No verified release for this executable is available on this platform.");

    return result;
  };

  const latest = (signal: AbortSignal) => registry.latest(id, signal);
  const directory = nativeDirectory(id, probe);
  const publisherName = id === "oh-my-pi" ? (probe.platform === "win32" ? "omp.exe" : "omp") : "fx";
  const info = await lstat(resolved);

  if (
    !directory ||
    !info.isFile() ||
    info.nlink !== 1 ||
    (process.getuid && info.uid !== process.getuid()) ||
    dirname(resolved) !== (await realpath(directory).catch(() => undefined)) ||
    basename(resolved) !== publisherName
  )
    return {
      method: CliInstallMethod.OTHER,
      version: initial.version,
      latest,
      detail: "Update this copy through the installer that owns its directory.",
    };

  return {
    method: CliInstallMethod.NATIVE,
    version: initial.version,
    resource: `file:${resolved}`,
    latest,
    update: async (version, signal, onLines) => {
      if (!isAcpUpdate(id, initial.version, version))
        throw new Error("Choose a newer published release of this executable.");
      const [current, next] = await Promise.all([read(signal, initial.version), read(signal, version)]);
      const stage = await mkdtemp(join(dirname(resolved), ".canopy-acp-"));

      try {
        const expected =
          current.dist.format === "raw"
            ? current.dist.sha256
            : await digest(await stageBinary(current.dist, join(stage, "current"), target, get, signal), signal);

        if ((await digest(resolved, signal)) !== expected)
          throw new Error(
            "The installed binary differs from the published release. Update this copy with its original installer.",
          );
        onLines(["Downloading the verified release for this executable."]);
        const file = await stageBinary(next.dist, join(stage, "next"), target, get, signal);

        if ((await binaryVersion(id, file, probe.platform))?.version !== version)
          throw new Error("The downloaded binary does not identify the requested release.");
        await chmod(file, initial.mode);

        if (
          (await realpath(exe)) !== resolved ||
          (await binaryVersion(id, resolved, probe.platform))?.revision !== initial.revision
        )
          throw new Error("The selected executable changed. Check for updates again.");
        signal.throwIfAborted();
        await rename(file, resolved);
      } finally {
        await rm(stage, { recursive: true, force: true, maxRetries: 3 });
      }
    },
  };
}
