import { serializeAgentTool } from "../agent-tools/queue.ts";
import { abortable } from "../agent-tools/device-pool-state.ts";
import { ACP_REGISTRY_INSTALL_TIMEOUT_MS, ACP_REGISTRY_LIST_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { downloadBytes, openDownload, registryUrl, type RegistryDownload } from "./download.ts";
import { registryHost } from "./host.ts";
import { install } from "./install.ts";
import {
  parseIndex,
  RegistryError,
  registryId,
  registryVersion,
  selectDistribution,
  type Agent,
  type RegistryEntry,
  type RegistryHost,
} from "./manifest.ts";

const cacheMs = 5 * 60_000;

function deadline(limit: number, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(limit);

  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export class AcpRegistry {
  #cache?: { entries: Agent[]; expires: number };
  constructor(
    readonly open: RegistryDownload = openDownload,
    readonly host: () => RegistryHost = registryHost,
  ) {}

  async #readIndex(signal: AbortSignal) {
    const chunks: Uint8Array[] = [];

    for await (const bytes of downloadBytes(this.open, registryUrl, 2 * 1024 * 1024, signal)) chunks.push(bytes);
    signal.throwIfAborted();
    const entries = parseIndex(Buffer.concat(chunks));
    this.#cache = { entries, expires: Date.now() + cacheMs };

    return entries;
  }

  async list(query: string, cancellation?: AbortSignal): Promise<RegistryEntry[]> {
    const signal = deadline(ACP_REGISTRY_LIST_TIMEOUT_MS, cancellation);

    try {
      signal.throwIfAborted();

      if (query.length > 128) throw new RegistryError("Use up to 128 characters to search the ACP Registry.");

      const entries = await abortable(
        serializeAgentTool("acp-registry-list", () => {
          signal.throwIfAborted();

          if (this.#cache && this.#cache.expires > Date.now()) return Promise.resolve(this.#cache.entries);

          return this.#readIndex(signal);
        }),
        signal,
      );

      const host = this.host();
      const text = query.trim().toLowerCase();

      return entries
        .filter(
          (entry) =>
            `${entry.id} ${entry.name} ${entry.description}`.toLowerCase().includes(text) &&
            selectDistribution(entry, host),
        )
        .slice(0, 100)
        .map(({ id, name, version, description }) => ({ id, name, version, description }));
    } catch (error) {
      if (signal.aborted) throw new RegistryError("The ACP Registry search was interrupted or timed out.");

      if (error instanceof RegistryError) throw error;
      throw new RegistryError("Could not read the public ACP Registry. Check the worker connection and retry.");
    }
  }

  async install(dataDir: string, id: string, version: string, cancellation?: AbortSignal) {
    const signal = deadline(ACP_REGISTRY_INSTALL_TIMEOUT_MS, cancellation);

    try {
      signal.throwIfAborted();

      if (!registryId.safeParse(id).success || !registryVersion.safeParse(version).success)
        throw new RegistryError("Select an agent ID and an exact version from the ACP Registry.");
      // Installation always reads the official index again, including on a retry or a local cache hit.
      const entries = await this.#readIndex(deadline(ACP_REGISTRY_LIST_TIMEOUT_MS, signal));
      const entry = entries.find((agent) => agent.id === id && agent.version === version);

      if (!entry) throw new RegistryError("This agent version is no longer in the ACP Registry. Refresh the list.");
      const host = this.host();
      const dist = selectDistribution(entry, host);

      if (!dist) throw new RegistryError("This agent version has no supported distribution on this worker.");

      return await install(dataDir, entry, dist, host, this.open, signal);
    } catch (error) {
      if (signal.aborted) throw new RegistryError("The ACP agent installation was interrupted or timed out.");

      if (error instanceof RegistryError) throw error;
      throw new RegistryError(
        "Could not install the ACP agent. Check the download, disk space and runtime on this worker.",
      );
    }
  }
}
