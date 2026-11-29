import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { distributionHash, entryReceipt, launchHash } from "./receipts.ts";
import { resolveAcpExecutable } from "../cli-tools/acp-executable.ts";
import { abortable } from "../agent-tools/device-pool-state.ts";
import { cleanStaging, installedFile, statIfPresent, subdirectory } from "./files.ts";
import { unpackBinary } from "./archive.ts";
import { downloadBytes, type RegistryDownload } from "./download.ts";
import { RegistryError, relativeFile, type Distribution, type RegistryEntry, type RegistryHost } from "./manifest.ts";
import { installPackage } from "./packages.ts";

const compressedLimit = 384 * 1024 ** 2;
const maxExecutablePath = 1024;
const installing = new Map<string, Promise<void>>();

async function executable(directory: string, command: string) {
  if (!relativeFile(command)) throw new RegistryError("The installed ACP executable has an invalid path.");
  const root = join(directory, "agent");
  const path = join(root, command);
  await installedFile(root, path);

  if (!resolveAcpExecutable(path, "")) throw new RegistryError("The installed ACP command is not executable.");

  return path;
}

async function installed(directory: string, dist?: Distribution): Promise<string | undefined> {
  const info = await statIfPresent(directory);

  if (!info) return undefined;

  if (!info.isDirectory()) throw new RegistryError("The ACP install location is not a directory.");
  const marker = join(directory, "entry.json");
  const meta = await lstat(marker);

  if (!meta.isFile() || meta.size > 8192) throw new RegistryError("The local ACP install record is invalid.");
  const record = entryReceipt.parse(JSON.parse(await readFile(marker, "utf8")));

  const path = await executable(directory, record.command);

  if (dist && record.launchHash && record.launchHash !== launchHash(dist))
    throw new RegistryError("The local ACP installation has inconsistent launch defaults.");

  if (dist && !record.launchHash) {
    // The caller matched the whole distribution digest. Enrich legacy receipts without exposing a partial record.
    const temporary = join(directory, `entry-${crypto.randomUUID()}.tmp`);

    try {
      await writeFile(temporary, JSON.stringify({ command: record.command, launchHash: launchHash(dist) }), {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
      await rename(temporary, marker);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  return path;
}

export async function downloadBinary(
  dist: Extract<Distribution, { kind: "binary" }>,
  file: string,
  open: RegistryDownload,
  signal: AbortSignal,
) {
  const sum = createHash("sha256");

  async function* chunks() {
    for await (const bytes of downloadBytes(open, dist.archive, compressedLimit, signal)) {
      sum.update(bytes);
      yield bytes;
    }
  }

  await pipeline(chunks(), createWriteStream(file, { flags: "wx", mode: 0o600 }), { signal });

  if (dist.sha256 && sum.digest("hex") !== dist.sha256)
    throw new RegistryError("The ACP agent archive SHA-256 did not match the registry.");
}

async function publish(
  parent: string,
  destination: string,
  dist: Distribution,
  version: string,
  host: RegistryHost,
  open: RegistryDownload,
  signal: AbortSignal,
) {
  const stage = await mkdtemp(join(parent, ".stage-"));
  const ready = join(stage, "install");
  const directory = join(ready, "agent");
  const scratch = join(stage, "scratch");

  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await mkdir(scratch, { mode: 0o700 });
    let command: string;

    if (dist.kind === "binary" && host.target) {
      const file = join(scratch, "artifact");
      await downloadBinary(dist, file, open, signal);
      command = await unpackBinary(dist, file, directory, host.target, signal, host.bzip2);

      if (dist.manager === "oh-my-pi") {
        // OMP looks two directories above its binary before it will replace a managed installation.
        await writeFile(join(ready, "manager.json"), JSON.stringify({ manager: "canopy", name: "Canopy" }), {
          flag: "wx",
          mode: 0o600,
        });
      }
    } else if (dist.kind !== "binary") {
      command = await installPackage(dist, version, directory, scratch, host, signal);
    } else throw new RegistryError("The selected ACP binary does not support this platform.");

    if (join(destination, "agent", command).length > maxExecutablePath)
      throw new RegistryError("The installed ACP executable path exceeds the profile limit of 1024 characters.");
    await executable(ready, command);
    await writeFile(join(ready, "entry.json"), JSON.stringify({ command, launchHash: launchHash(dist) }), {
      flush: true,
      mode: 0o600,
      flag: "wx",
    });
    signal.throwIfAborted();

    try {
      await rename(ready, destination);
    } catch (error) {
      // Two processes may prepare the same version. Only reuse a complete, validated winner.
      if (!(await installed(destination))) throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function install(
  dataDir: string,
  entry: RegistryEntry,
  dist: Distribution,
  host: RegistryHost,
  open: RegistryDownload,
  signal: AbortSignal,
) {
  await mkdir(dataDir, { mode: 0o700, recursive: true });
  const root = await subdirectory(await realpath(resolve(dataDir)), ["acp-registry"]);
  const staging = await subdirectory(root, [".staging"]);
  await cleanStaging(staging);

  const parent = await subdirectory(root, [
    entry.id,
    entry.version,
    host.target ?? `${process.platform}-${process.arch}`,
  ]);

  const source = distributionHash(dist);
  const directory = join(parent, source);

  for (;;) {
    signal.throwIfAborted();
    const path = await installed(directory, dist);

    if (path) {
      signal.throwIfAborted();

      return { executablePath: path, launchArgs: dist.args, env: dist.env };
    }

    const active = installing.get(directory);

    if (active) {
      // A new request keeps its own cancellation and can retry a failed predecessor.
      await abortable(
        active.catch(() => {}),
        signal,
      );
      continue;
    }

    const task = publish(staging, directory, dist, entry.version, host, open, signal);
    installing.set(directory, task);

    try {
      await task;
    } finally {
      installing.delete(directory);
    }
  }
}
