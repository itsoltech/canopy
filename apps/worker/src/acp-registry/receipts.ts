import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { z } from "zod";
import { resolveAcpExecutable } from "../cli-tools/acp-executable.ts";
import { registryId, relativeFile, validRegistryPin, type Distribution } from "./manifest.ts";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const entryReceipt = z.object({ command: z.string().max(1024), launchHash: digest.optional() });

export function distributionHash(dist: Distribution) {
  // The hash also identifies installs created before launch defaults were included in the receipt.
  return createHash("sha256").update(JSON.stringify(dist)).digest("hex");
}

export function launchHash(dist: Pick<Distribution, "args" | "env">) {
  const env = dist.env
    .map(({ name, value }) => [name, value] as const)
    .sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1));

  return createHash("sha256")
    .update(JSON.stringify([dist.args, env]))
    .digest("hex");
}

export interface InstalledRelease {
  readonly root: string;
  readonly agentId: string;
  readonly version: string;
  readonly platform: string;
  readonly source: string;
  readonly executablePath: string;
  readonly launchHash: string | undefined;
  readonly timestamp: Date;
}

/** A saved original path and a persisted activation both have to identify an actual completed install. */
export function readRelease(
  root: string,
  agentId: string,
  version: string,
  platform: string,
  source: string,
): InstalledRelease | undefined {
  if (
    !registryId.safeParse(agentId).success ||
    !validRegistryPin(agentId, version) ||
    !/^[a-z0-9][a-z0-9_-]{1,64}$/.test(platform) ||
    !digest.safeParse(source).success
  )
    return undefined;

  try {
    let directory = root;

    for (const part of [agentId, version, platform, source]) {
      if (!lstatSync(directory).isDirectory()) return undefined;
      directory = join(directory, part);
    }

    const payload = join(directory, "agent");

    if (!lstatSync(directory).isDirectory() || !lstatSync(payload).isDirectory()) return undefined;
    const marker = join(directory, "entry.json");
    const meta = lstatSync(marker);

    if (!meta.isFile() || meta.size > 8192) return undefined;
    const record = entryReceipt.parse(JSON.parse(readFileSync(marker, "utf8")));
    const command = relativeFile(record.command);

    if (!command || command !== record.command) return undefined;
    const executablePath = join(payload, command);
    const rel = relative(payload, realpathSync(executablePath));

    if (
      !rel ||
      rel === ".." ||
      rel.startsWith(`..${sep}`) ||
      isAbsolute(rel) ||
      !statSync(executablePath).size ||
      !resolveAcpExecutable(executablePath, "")
    )
      return undefined;

    return {
      root,
      agentId,
      version,
      platform,
      source,
      executablePath,
      launchHash: record.launchHash,
      timestamp: meta.mtime,
    };
  } catch {
    return undefined;
  }
}

export function originalRelease(dataDir: string, executablePath: string) {
  if (!isAbsolute(executablePath)) return undefined;

  try {
    const root = join(realpathSync(dataDir), "acp-registry");
    const [id, version, platform, source, payload] = relative(root, executablePath).split(sep);

    if (!id || !version || !platform || !source || payload !== "agent") return undefined;
    const release = readRelease(root, id, version, platform, source);

    return release?.executablePath === executablePath ? release : undefined;
  } catch {
    return undefined;
  }
}
