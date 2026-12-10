import type { AdmissionGateway } from "./api-admission.ts";
import { addAbortListener } from "node:events";
import { Schema } from "effect";
import { Code, ConnectError } from "@connectrpc/connect";

export interface GitHubRepoScope {
  repositoryId: string;
  repositoryName?: string;
}

export function repositoryCacheKey(key: string, scope?: GitHubRepoScope) {
  if (!scope || matchesRepositoryKey(key, scope)) return key;

  return `repo:${scope.repositoryId}:${key}`;
}

/** Match complete key components, including legacy PR-detail and repository identity keys. */
export function matchesRepositoryKey(key: string, scope: GitHubRepoScope, pullRequests?: ReadonlySet<string>) {
  const [family, subject] = key.split(":", 2);

  if (subject === scope.repositoryId || (subject && pullRequests?.has(subject))) return true;

  if (family === "linked-batch") return key.split(":").some((id, i) => i % 2 === 1 && id === scope.repositoryId);
  const name = scope.repositoryName?.toLowerCase();

  if (!name) return false;

  if (family === "repository" && subject?.toLowerCase() === name) return true;
  const path = key.match(/:.*?\/repos\/([^/:?]+\/[^/:?]+)(?:[/:?]|$)/i);

  return path?.[1]?.toLowerCase() === name;
}

const gateways = new WeakMap<AdmissionGateway, GitHubMemoryCache>();

/** SQL still validates every read; this LRU only avoids reparsing the same verified JSON generation. */
export class GitHubMemoryCache {
  #entries = new Map<string, { generation: bigint; text: string; value: Schema.JsonObject; bytes: number }>();
  #bytes = 0;

  #epochs = new Map<string, { generation: number; readers: number; invalidating: number }>();

  #waiting = new Map<string, Set<() => void>>();
  #recovery: ReturnType<typeof setTimeout> | undefined;

  async waitForFill(key: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const waiters = this.#waiting.get(key) ?? new Set<() => void>();
    const { promise, resolve } = Promise.withResolvers<void>();
    waiters.add(resolve);
    this.#waiting.set(key, waiters);

    if (!this.#recovery) {
      this.#recovery = setTimeout(() => {
        this.#recovery = undefined;

        for (const key of this.#waiting.keys()) this.wakeFill(key);
      }, 500);
      this.#recovery.unref();
    }

    const listener = addAbortListener(signal, () => resolve());

    try {
      await promise;
      signal.throwIfAborted();
    } finally {
      listener[Symbol.dispose]();
      waiters.delete(resolve);

      if (!waiters.size) this.#waiting.delete(key);

      if (!this.#waiting.size) {
        clearTimeout(this.#recovery);
        this.#recovery = undefined;
      }
    }
  }

  wakeFill(key: string) {
    for (const resolve of this.#waiting.get(key) ?? []) resolve();
  }

  static for(gateway: AdmissionGateway) {
    const existing = gateways.get(gateway);

    if (existing) return existing;
    const cache = new GitHubMemoryCache();
    gateways.set(gateway, cache);

    return cache;
  }

  capture(owner: string, account: string, scope?: GitHubRepoScope) {
    const key = scope && JSON.stringify([owner, account, scope.repositoryId]);
    const epoch = key && (this.#epochs.get(key) ?? { generation: 0, readers: 0, invalidating: 0 });

    if (key && epoch) {
      epoch.readers++;
      this.#epochs.set(key, epoch);
    }

    const before = epoch && epoch.generation;
    const denied = !!epoch && epoch.invalidating > 0;
    const current = () => !epoch || (!denied && epoch.generation === before);

    const release = () => {
      if (key && epoch && --epoch.readers === 0 && !epoch.invalidating) this.#epochs.delete(key);
    };

    return {
      current,
      check() {
        if (!current()) throw new ConnectError("Repository access changed.", Code.PermissionDenied);
      },
      release,
      [Symbol.dispose]: release,
    };
  }

  invalidateRepository(owner: string, account: string, scope: GitHubRepoScope) {
    const key = JSON.stringify([owner, account, scope.repositoryId]);
    const epoch = this.#epochs.get(key) ?? { generation: 0, readers: 0, invalidating: 0 };
    epoch.generation++;
    epoch.invalidating++;
    this.#epochs.set(key, epoch);
    const prefix = `${owner}:${account}:`;

    for (const [id, entry] of this.#entries) {
      if (!id.startsWith(prefix)) continue;
      const key = id.slice(id.indexOf(":", prefix.length) + 1);

      if (!matchesRepositoryKey(key, scope)) continue;
      this.#entries.delete(id);
      this.#bytes -= entry.bytes;
    }

    return (removed: ReadonlySet<string>) => {
      for (const [id, entry] of this.#entries) {
        if (!id.startsWith(prefix) || !removed.has(id.slice(id.indexOf(":", prefix.length) + 1))) continue;
        this.#entries.delete(id);
        this.#bytes -= entry.bytes;
      }

      if (!--epoch.invalidating && !epoch.readers) this.#epochs.delete(key);
    };
  }

  evict(key: string) {
    const entry = this.#entries.get(key);

    if (!entry) return;
    this.#bytes -= entry.bytes;
    this.#entries.delete(key);
  }

  clear(prefix = "") {
    for (const key of this.#entries.keys()) if (key.startsWith(prefix)) this.evict(key);
  }

  read(key: string, generation: bigint, text: string | null) {
    const previous = this.#entries.get(key);

    if (text && previous?.generation === generation && previous.text === text) {
      this.#entries.delete(key);
      this.#entries.set(key, previous);

      return previous.value;
    }

    if (previous) {
      this.#bytes -= previous.bytes;
      this.#entries.delete(key);
    }

    if (!text) return null;
    const value = Schema.decodeUnknownSync(Schema.JsonObject)(JSON.parse(text));
    const bytes = Buffer.byteLength(text);

    if (bytes <= 33_554_432) {
      while (this.#bytes + bytes > 33_554_432) {
        const oldest = this.#entries.entries().next().value;

        if (!oldest) break;
        this.#bytes -= oldest[1].bytes;
        this.#entries.delete(oldest[0]);
      }

      this.#entries.set(key, { generation, text, value, bytes });
      this.#bytes += bytes;
    }

    return value;
  }
}
