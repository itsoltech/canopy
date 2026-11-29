import { isIP } from "node:net";
import { publicBotAddress } from "../bots/download.ts";
import { parsePiAcpVersion, validAcpVersion } from "@canopy/domain/acp-agent-versions";
import { envListProblems } from "@canopy/domain";
import { secureReleaseUrl } from "@canopy/domain/release/http";
import { z } from "zod";

export class RegistryError extends Error {}

export interface RegistryHost {
  target: string | undefined;
  npm: string | null;
  uv: string | null;
  python: string | null;
  bzip2?: string | null;
}

const reservedFilename = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;

export const registryId = z
  .string()
  .max(96)
  .regex(/^[a-z][a-z0-9-]*$/)
  .refine((id) => !reservedFilename.test(id));

export const registryVersion = z
  .string()
  .max(64)
  .regex(/^\d+\.\d+\.\d+$/)
  .refine((version) => validAcpVersion("", version));

export function validRegistryPin(id: string, version: string) {
  return id === "pi"
    ? version.length <= 128 && Boolean(parsePiAcpVersion(version))
    : registryVersion.safeParse(version).success;
}

const literal = z.string().refine((value) => !/[\0\r\n]/.test(value));

/** Includes Windows drive paths, ADS, DOS devices and Win32 aliases, regardless of the current OS. */
export function relativeFile(value: string): string | undefined {
  const path = value.replace(/^(?:\.\/)+/, "").replace(/\/$/, "");

  if (!path || path.length > 1024) return undefined;
  const parts = path.split("/");

  if (
    parts.length > 48 ||
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        /[. ]$/.test(part) ||
        reservedFilename.test(part) ||
        /[\\:"<>|?*]/.test(part) ||
        [...part].some((ch) => ch.charCodeAt(0) < 32),
    )
  )
    return undefined;

  return path;
}

const launchFields = {
  args: z.array(literal.max(1024)).max(64).default([]),
  env: z
    .record(z.string(), literal.max(2048))
    .default({})
    .transform((values) => Object.entries(values).map(([name, value]) => ({ name, value }))),
};

type Launch = { args: string[]; env: { name: string; value: string }[] };

export type Distribution =
  | (Launch & {
      kind: "binary";
      archive: string;
      format: "zip" | "tgz" | "tbz2" | "raw";
      cmd: string;
      sha256?: string | undefined;
      manager?: "oh-my-pi";
    })
  | (Launch & { kind: "pi"; adapter: string; engine: string })
  | (Launch & { kind: "npx" | "uvx"; name: string });

const binary = z.object({
  archive: z.string().max(4096),
  cmd: z.string().max(1024),
  sha256: z
    .string()
    .regex(/^[a-f\d]{64}$/i)
    .optional(),
  ...launchFields,
});

const distributionPackage = z.object({ package: z.string().max(256), ...launchFields });

export const registryAgent = z.object({
  id: registryId,
  name: z.string().trim().min(1).max(160),
  version: registryVersion,
  description: z.string().trim().min(1).max(2048),
  distribution: z.object({
    binary: z.record(z.string(), z.unknown()).optional(),
    npx: z.unknown().optional(),
    uvx: z.unknown().optional(),
  }),
});

const registry = z.object({
  version: z
    .string()
    .max(64)
    .regex(/^1\.\d+\.\d+$/),
  agents: z.array(z.unknown()).max(2048),
});

export type Agent = z.infer<typeof registryAgent>;

export type RegistryEntry = Pick<Agent, "id" | "name" | "version" | "description">;

export function parseIndex(body: Buffer): Agent[] {
  const document = registry.safeParse(JSON.parse(body.toString("utf8")));

  if (!document.success) throw new RegistryError("The ACP Registry returned an unsupported index.");
  const agents: Agent[] = [];
  const ids = new Set<string>();

  for (const item of document.data.agents) {
    const parsed = registryAgent.safeParse(item);

    if (!parsed.success) continue;

    if (ids.has(parsed.data.id)) throw new RegistryError("The ACP Registry returned duplicate agent IDs.");
    ids.add(parsed.data.id);
    agents.push(parsed.data);
  }

  return agents;
}

function usableEnv({ env }: Launch) {
  return (
    !envListProblems("native", env).length &&
    env.every(({ name }) => !/(TOKEN|SECRET|PASSW(?:OR)?D|API_?KEY|CREDENTIAL|PRIVATE|AUTH)/i.test(name))
  );
}

export function registryHttpsUrl(value: string) {
  const url = secureReleaseUrl(value);

  const host = url.hostname
    .replace(/^\[|\]$/g, "")
    .toLowerCase()
    .replace(/\.$/, "");

  if (host === "localhost" || host.endsWith(".localhost") || (isIP(host) && !publicBotAddress(host)))
    throw new RegistryError("The ACP Registry download must use a public address.");

  return url;
}

function binaryDistribution(manifest: Agent, target: string, bzip2: boolean): Distribution | undefined {
  const result = binary.safeParse(manifest.distribution.binary?.[target]);

  if (!result.success || !usableEnv(result.data)) return undefined;
  const { archive, cmd, args, env, sha256 } = result.data;
  const windows = target.startsWith("windows-");
  let child = relativeFile(windows ? cmd.replaceAll("\\", "/") : cmd);

  if (!child) return undefined;

  if (windows && !child.split("/").at(-1)?.includes(".")) child += ".exe";

  if (windows && !/\.(?:exe|com|bat|cmd)$/i.test(child)) return undefined;
  let url: URL;

  try {
    url = registryHttpsUrl(archive);
  } catch {
    return undefined;
  }

  const filename = (url.searchParams.get("file") ?? url.pathname.split("/").at(-1) ?? "").toLowerCase();

  const format = filename.endsWith(".zip")
    ? "zip"
    : /\.(?:tar\.gz|tgz)$/.test(filename)
      ? "tgz"
      : bzip2 && /\.(?:tar\.bz2|tbz2)$/.test(filename)
        ? "tbz2"
        : !filename.replace(manifest.version, "").includes(".") || /\.(?:exe|bin)$/.test(filename)
          ? "raw"
          : undefined;

  if (windows && format === "raw" && !/\.(?:exe|com)$/i.test(child)) return undefined;

  return format && { kind: "binary", format, archive: url.href, cmd: child, args, env, sha256: sha256?.toLowerCase() };
}

const npmSpec = /^((?:@[a-z\d][a-z\d._-]*\/)?[a-z\d][a-z\d._-]*)(?:@([\d.]+))?$/;
const pythonSpec = /^([a-z\d](?:[a-z\d._-]*[a-z\d])?)(?:(?:==|@)([\d.]+))?$/i;

function packageDistribution(manifest: Agent, kind: "npx" | "uvx"): Distribution | undefined {
  const parsed = distributionPackage.safeParse(manifest.distribution[kind]);

  if (!parsed.success || !usableEnv(parsed.data)) return undefined;
  const { package: spec, args, env } = parsed.data;
  const match = (kind === "npx" ? npmSpec : pythonSpec).exec(spec);

  if (!match?.[1] || (match[2] && match[2] !== manifest.version)) return undefined;

  return { kind, name: match[1], args, env };
}

export function selectDistribution(manifest: Agent, host: RegistryHost): Distribution | undefined {
  return (
    (host.target && binaryDistribution(manifest, host.target, Boolean(host.bzip2))) ||
    (host.npm && packageDistribution(manifest, "npx")) ||
    (host.uv && host.python && packageDistribution(manifest, "uvx")) ||
    undefined
  );
}
