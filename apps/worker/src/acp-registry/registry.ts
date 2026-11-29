import { ACP_REGISTRY_INSTALL_TIMEOUT_MS, ACP_REGISTRY_LIST_TIMEOUT_MS } from "@canopy/domain/acp-agents";
import { abortable } from "../agent-tools/device-pool-state.ts";
import { serializeAgentTool } from "../agent-tools/queue.ts";
import { curatedAcpIds, resolveCuratedAcp, resolvePi } from "./curated.ts";
import { downloadBytes, openDownload, registryUrl, type RegistryDownload } from "./download.ts";
import { registryHost } from "./host.ts";
import { install } from "./install.ts";
import { previousLaunch } from "./legacy.ts";
import { activate, activeRelease, incompatibleLaunch, refuseDowngrade } from "./managed.ts";
import {
  parseIndex,
  RegistryError,
  registryId,
  selectDistribution,
  validRegistryPin,
  type Agent,
  type Distribution,
  type RegistryEntry,
  type RegistryHost,
} from "./manifest.ts";
import { launchHash, originalRelease } from "./receipts.ts";

const cacheMs = 5 * 60_000;

type Source = { entry: RegistryEntry; dist: Distribution };

type Cached<T> = { value: T; expires: number };

type ReadMode = "browse" | "check" | "install";

function reusable<T>(cache: Cached<T>, before: Cached<T> | undefined, mode: ReadMode) {
  return cache.expires > Date.now() && (mode === "browse" || (mode === "check" && cache !== before));
}

function deadline(limit: number, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(limit);

  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function publicEntry({ id, name, version, description }: RegistryEntry): RegistryEntry {
  return { id, name, version, description };
}

function report(cause: unknown, signal: AbortSignal, interrupted: string, fallback: string): never {
  if (signal.aborted) throw new RegistryError(interrupted);

  if (cause instanceof RegistryError) throw cause;
  throw new RegistryError(fallback);
}

export class AcpRegistry {
  readonly #key = crypto.randomUUID();
  #cache?: Cached<Agent[]>;
  readonly #curated = new Map<string, Cached<Source | undefined> & { host: string }>();

  constructor(
    readonly open: RegistryDownload = openDownload,
    readonly host: () => RegistryHost = registryHost,
  ) {}

  async #readIndex(signal: AbortSignal) {
    const chunks: Uint8Array[] = [];

    for await (const bytes of downloadBytes(this.open, registryUrl, 2 * 1024 * 1024, signal)) chunks.push(bytes);
    signal.throwIfAborted();
    const entries = parseIndex(Buffer.concat(chunks));
    this.#cache = { value: entries, expires: Date.now() + cacheMs };

    return entries;
  }

  #index(signal: AbortSignal, mode: ReadMode) {
    // A simultaneous check can use the index fetched after it started. Each caller keeps its own cancellation.
    const before = this.#cache;

    return abortable(
      serializeAgentTool(this.#key, async () => {
        signal.throwIfAborted();
        const cache = this.#cache;

        if (cache && reusable(cache, before, mode)) return cache.value;

        return this.#readIndex(signal);
      }),
      signal,
    );
  }

  #curatedSource(id: string, host: RegistryHost, signal: AbortSignal, mode: ReadMode) {
    const piWithoutNpm = id === "pi" && !host.npm;

    // A manually installed Pi pair can check its publisher metadata. The catalog still needs a usable installer.
    if (piWithoutNpm && mode === "browse") return Promise.resolve(undefined);

    if (piWithoutNpm && mode === "install")
      throw new RegistryError("Install Node.js and npm on this worker to install or update Pi from the ACP Registry.");
    const before = this.#curated.get(id);
    const platform = JSON.stringify([host.target, host.npm]);

    return abortable(
      serializeAgentTool(this.#key + "/" + id, async () => {
        signal.throwIfAborted();
        const cache = this.#curated.get(id);

        if (cache?.host === platform && reusable(cache, before, mode)) return cache.value;

        const value = piWithoutNpm
          ? await resolvePi(this.open, signal)
          : await resolveCuratedAcp(id, host, this.open, signal);

        signal.throwIfAborted();
        this.#curated.set(id, { value, expires: Date.now() + cacheMs, host: platform });

        return value;
      }),
      signal,
    );
  }

  async list(query: string, cancellation?: AbortSignal): Promise<RegistryEntry[]> {
    const signal = deadline(ACP_REGISTRY_LIST_TIMEOUT_MS, cancellation);

    try {
      signal.throwIfAborted();

      if (query.length > 128) throw new RegistryError("Use up to 128 characters to search the ACP Registry.");
      const host = this.host();
      // Reserve time to return matching entries when one of the independent publishers is offline.
      const browse = deadline(ACP_REGISTRY_LIST_TIMEOUT_MS - 1_000, signal);

      const [official, curated] = await Promise.all([
        this.#index(browse, "browse").then(
          (entries) => ({ entries }),
          (cause: unknown) => ({ error: cause }),
        ),
        Promise.allSettled(curatedAcpIds.map((id) => this.#curatedSource(id, host, browse, "browse"))),
      ]);

      signal.throwIfAborted();
      const results: RegistryEntry[] = [];

      for (const result of curated) if (result.status === "fulfilled" && result.value) results.push(result.value.entry);

      if ("entries" in official) {
        for (const entry of official.entries) {
          if (!curatedAcpIds.includes(entry.id) && selectDistribution(entry, host)) results.push(entry);
        }
      } else if (!results.length) throw official.error;

      const text = query.trim().toLowerCase();

      return results
        .filter((entry) => `${entry.id} ${entry.name} ${entry.description}`.toLowerCase().includes(text))
        .slice(0, 100)
        .map(publicEntry);
    } catch (error) {
      report(
        error,
        signal,
        "The ACP Registry search was interrupted or timed out.",
        "Could not read the public ACP Registry. Check the worker connection and retry.",
      );
    }
  }

  async #source(id: string, version: string | undefined, host: RegistryHost, signal: AbortSignal): Promise<Source> {
    if (!registryId.safeParse(id).success || (version !== undefined && !validRegistryPin(id, version)))
      throw new RegistryError("Select an agent ID and an exact version from the ACP Registry.");

    let source: Source | undefined;

    const mode = version === undefined ? "check" : "install";

    if (curatedAcpIds.includes(id)) source = await this.#curatedSource(id, host, signal, mode);
    else {
      // Revalidate even on local install hits. A latest check covers the whole official index.
      const agents = await this.#index(signal, mode);
      const entry = agents.find((agent) => agent.id === id);

      if (entry) {
        const dist = selectDistribution(entry, host);

        if (!dist) throw new RegistryError("This agent version has no supported distribution on this worker.");
        source = { entry, dist };
      }
    }

    if (!source || (version !== undefined && source.entry.version !== version))
      throw new RegistryError("This agent version is no longer in the ACP Registry for this worker. Refresh the list.");

    return source;
  }

  async latest(id: string, cancellation?: AbortSignal): Promise<string> {
    const signal = deadline(ACP_REGISTRY_LIST_TIMEOUT_MS, cancellation);

    try {
      signal.throwIfAborted();
      const { entry } = await this.#source(id, undefined, this.host(), signal);

      return entry.version;
    } catch (error) {
      report(
        error,
        signal,
        "The ACP version check was interrupted or timed out.",
        "Could not check the latest ACP release on this worker.",
      );
    }
  }

  async install(dataDir: string, id: string, version: string, cancellation?: AbortSignal) {
    const signal = deadline(ACP_REGISTRY_INSTALL_TIMEOUT_MS, cancellation);

    try {
      signal.throwIfAborted();
      const host = this.host();
      const { entry, dist } = await this.#source(id, version, host, deadline(ACP_REGISTRY_LIST_TIMEOUT_MS, signal));

      return await install(dataDir, entry, dist, host, this.open, signal);
    } catch (error) {
      report(
        error,
        signal,
        "The ACP agent installation was interrupted or timed out.",
        "Could not install the ACP agent. Check the download, disk space and runtime on this worker.",
      );
    }
  }

  async update(dataDir: string, executablePath: string, version: string, cancellation?: AbortSignal): Promise<void> {
    const signal = deadline(ACP_REGISTRY_INSTALL_TIMEOUT_MS, cancellation);

    try {
      signal.throwIfAborted();
      const origin = originalRelease(dataDir, executablePath);

      if (!origin) throw new RegistryError("Choose the original executable from a completed ACP catalog installation.");
      const active = activeRelease(origin);
      refuseDowngrade(active, version);

      if (active.version === version) return;

      const host = this.host();
      const metadata = deadline(ACP_REGISTRY_LIST_TIMEOUT_MS, signal);
      const { entry, dist } = await this.#source(origin.agentId, version, host, metadata);
      const defaults = launchHash(dist);

      if ((await previousLaunch(active, dist, host, this.open, metadata)) !== defaults) throw incompatibleLaunch();

      const result = await install(dataDir, entry, dist, host, this.open, signal);
      const target = originalRelease(dataDir, result.executablePath);

      if (!target || target.version !== version || target.launchHash !== defaults)
        throw new RegistryError("Could not verify the completed ACP installation. Retry the update on this worker.");
      signal.throwIfAborted();
      activate(origin, target, defaults, signal);
    } catch (error) {
      report(
        error,
        signal,
        "The ACP update was interrupted or timed out.",
        "Could not update the ACP agent. Check the download, disk space and runtime on this worker.",
      );
    }
  }
}
