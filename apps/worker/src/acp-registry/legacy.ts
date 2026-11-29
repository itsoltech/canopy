import { z } from "zod";
import { downloadBytes, RegistryHttpError, type RegistryDownload } from "./download.ts";
import { registryAgent, RegistryError, selectDistribution, type Distribution, type RegistryHost } from "./manifest.ts";
import { distributionHash, launchHash, type InstalledRelease } from "./receipts.ts";

const commits = z.array(z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) })).max(5);

const historyUnavailable = () =>
  new RegistryError(
    "Could not read the original ACP release from GitHub. Retry the update when the connection or GitHub rate limit recovers.",
  );

async function historicalJson(
  open: RegistryDownload,
  url: string,
  limit: number,
  signal: AbortSignal,
  allowMissing = false,
) {
  const chunks: Uint8Array[] = [];

  try {
    for await (const chunk of downloadBytes(open, url, limit, signal)) chunks.push(chunk);

    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (cause) {
    // The caller reports owner cancellation separately. A metadata timeout can be retried.
    // A deletion can be the most recent commit touching this file.
    if (!signal.aborted && allowMissing && cause instanceof RegistryHttpError && cause.status === 404) return undefined;
    throw historyUnavailable();
  }
}

/** The original format stored the full distribution digest in its directory but only the command in entry.json. */
export async function previousLaunch(
  active: InstalledRelease,
  next: Distribution,
  host: RegistryHost,
  open: RegistryDownload,
  signal: AbortSignal,
) {
  if (active.launchHash) return active.launchHash;

  if (distributionHash(next) === active.source) return launchHash(next);
  // The official build occasionally publishes this compatibility alias from the same upstream manifest.
  const id = active.agentId === "opencode-v2" ? "opencode" : active.agentId;
  const path = `${id}/agent.json`;
  const url = new URL("https://api.github.com/repos/agentclientprotocol/registry/commits");
  url.search = new URLSearchParams({ path, until: active.timestamp.toISOString(), per_page: "5" }).toString();

  const history = commits.safeParse(await historicalJson(open, url.href, 256 * 1024, signal));

  if (!history.success) throw historyUnavailable();

  for (const { sha } of history.data) {
    const snapshot = await historicalJson(
      open,
      `https://raw.githubusercontent.com/agentclientprotocol/registry/${sha}/${path}`,
      128 * 1024,
      signal,
      true,
    );

    const entry = registryAgent.safeParse(snapshot).data;

    if (!entry || entry.id !== id || entry.version !== active.version) continue;

    // A package manager installed since the original install must not hide the old fallback distribution.
    for (const candidate of [
      host,
      { ...host, target: undefined, npm: "npm" },
      { ...host, target: undefined, npm: null, uv: "uv", python: "python" },
    ]) {
      const dist = selectDistribution(entry, candidate);

      if (dist && distributionHash(dist) === active.source) return launchHash(dist);
    }
  }

  throw new RegistryError(
    "Could not verify the original ACP launch defaults. To use this release, add a new agent instance from the catalog and switch the thread to it.",
  );
}
