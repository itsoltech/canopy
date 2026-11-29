import { createReadStream, lstatSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { CliInstallMethod } from "@canopy/contracts";
import { z } from "zod";
import { registryHost } from "../acp-registry/host.ts";
import type { DiscoveredCli } from "./discovery.ts";
import { publisherJson, releaseVersion } from "./publisher-metadata.ts";
import type { RecipePlan, RecipeTools } from "./recipes.ts";

const updaterHost = "antigravity-cli-auto-updater-974169037036.us-central1.run.app";
const markers = [Buffer.from(updaterHost), Buffer.from("AGY_CLI_DISABLE_AUTO_UPDATE")];
const cached = new Map<string, { revision: string; native: boolean }>();

/** Google's flat Go binary has both its updater endpoint and the switch which disables background updates. */
async function googleBuild(path: string, platform: NodeJS.Platform) {
  let tail = Buffer.alloc(0);
  let missing = markers;
  let first = true;

  for await (const bytes of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
    const block = Buffer.concat([tail, bytes]);

    if (first) {
      if (!compiledHeader(block, platform)) return false;
      first = false;
    }

    missing = missing.filter((marker) => !block.includes(marker));

    if (!missing.length) return true;
    tail = Buffer.from(block.subarray(-128));
  }

  return false;
}

export function compiledHeader(bytes: Buffer, platform: NodeJS.Platform) {
  const magic = bytes.subarray(0, 4).toString("hex");

  if (platform === "win32") return magic.startsWith("4d5a");

  if (platform === "linux") return magic === "7f454c46";

  return (
    platform === "darwin" && ["cffaedfe", "feedfacf", "cafebabe", "bebafeca", "cafebabf", "bfbafeca"].includes(magic)
  );
}

export async function antigravityRevision(path: string, platform: NodeJS.Platform) {
  try {
    const file = await stat(path, { bigint: true });

    if (!file.isFile() || file.size > 768n * 1024n ** 2n) return;
    const revision = [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join("/");
    const known = cached.get(path);

    if (known?.revision === revision) return known.native ? revision : undefined;
    const native = await googleBuild(path, platform);

    if (cached.size >= 32) cached.clear();
    cached.set(path, { revision, native });

    return native ? revision : undefined;
  } catch {
    return undefined;
  }
}

function bootstrapAvailable(tools: RecipeTools) {
  const local = tools.env?.["LOCALAPPDATA"];

  const destination =
    tools.platform === "win32"
      ? local && join(local, "agy", "bin", "agy.exe")
      : join(tools.home, ".local", "bin", "agy");

  try {
    return !!destination && !tools.which("agy") && !lstatSync(destination, { throwIfNoEntry: false });
  } catch {
    return false;
  }
}

export function antigravityPlan(cli: DiscoveredCli, tools: RecipeTools): RecipePlan {
  if (cli.method === CliInstallMethod.NATIVE && cli.nativeRevision && cli.version)
    return { recipe: { kind: "run", argv: [cli.resolvedPath, "update"] } };

  if (
    cli.method === CliInstallMethod.NOT_INSTALLED &&
    !cli.configuredPath &&
    !cli.detail &&
    ["linux", "darwin", "win32"].includes(tools.platform) &&
    ["arm64", "x64"].includes(process.arch)
  ) {
    if (!bootstrapAvailable(tools))
      return { detail: "Check the installation directory for an existing Antigravity launcher." };

    if (tools.platform === "win32")
      return {
        recipe: { kind: "script", shell: "powershell", url: "https://antigravity.google/cli/install.ps1", args: [] },
      };

    return { recipe: { kind: "script", url: "https://antigravity.google/cli/install.sh", args: [] } };
  }

  return {
    detail: cli.path
      ? "Check the selected Antigravity executable and update it with its original installer."
      : "Install Antigravity CLI on this computer using Google's installer.",
  };
}

/** Google's bootstrap and self-update select the current platform release; reject a stale pin before running either. */
export async function checkAntigravityTarget(
  before: DiscoveredCli,
  target: string,
  tools: RecipeTools,
  current: () => Promise<DiscoveredCli>,
) {
  if (target !== "latest") {
    const platform = registryHost().target?.replace("x86_64", "amd64").replace("aarch64", "arm64").replaceAll("-", "_");

    if (!platform) throw new Error("No Antigravity release is available for this platform.");

    const manifest = await publisherJson(
      `https://${updaterHost}/manifests/${platform}.json`,
      z.object({ version: releaseVersion }),
      AbortSignal.timeout(15_000),
    );

    if (manifest.version !== target)
      throw new Error("The current Antigravity release has changed. Check for updates again.");
  }

  const active = await current();

  if (
    active.configuredPath !== before.configuredPath ||
    active.path !== before.path ||
    active.resolvedPath !== before.resolvedPath
  )
    throw new Error("The Antigravity selection changed. Check for updates again.");

  if (
    before.path &&
    (!before.nativeRevision ||
      (await realpath(before.path).catch(() => "")) !== before.resolvedPath ||
      (await antigravityRevision(before.resolvedPath, tools.platform)) !== before.nativeRevision)
  )
    throw new Error("The selected Antigravity installation changed. Check for updates again.");

  if (!before.path && !bootstrapAvailable(tools))
    throw new Error("The Antigravity installation location changed. Check for updates again.");
}
