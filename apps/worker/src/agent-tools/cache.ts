import { statSync } from "node:fs";
import { AgentTool } from "@canopy/contracts";
import { discoverAgentTool, type AgentToolProbe, type DiscoveredAgentTool } from "./probe.ts";
import type { AgentToolScope } from "./scope.ts";
import type { AgentToolSpec } from "./specs.ts";

interface CachedDiscovery {
  readonly found: DiscoveredAgentTool;
  readonly identity: string;
  readonly until: number;
}

const identity = (path: string): string => {
  try {
    const file = statSync(path);

    return `${file.dev}/${file.ino}/${file.ctimeMs}/${file.mtimeMs}/${file.size}`;
  } catch {
    return "";
  }
};

function discoveryKey(spec: AgentToolSpec, scope: AgentToolScope) {
  return JSON.stringify([spec.tool, spec.version, scope.session ?? "", scope.platform ?? "", scope.deviceId ?? ""]);
}

/** Polling reuses a recent runtime check, but replacing/removing the executable forces discovery. */
export class AgentToolDiscoveryCache {
  readonly #entries = new Map<string, CachedDiscovery>();
  readonly #pending = new Map<string, Promise<DiscoveredAgentTool>>();

  preview(spec: AgentToolSpec, probe: AgentToolProbe, session: string, browserPinned: boolean) {
    // Only Windows Desktop's status command uses a named session.
    if (spec.tool === AgentTool.DESKTOP && (probe.platform ?? process.platform) === "win32")
      return this.discover(spec, probe, { session });

    const key = discoveryKey(spec, {});
    const cached = this.#entries.get(key);

    if (spec.tool === AgentTool.DEVICE) {
      // The live catalog checks availability. A version check must never populate the Ready cache.
      if (cached?.found.version === spec.version && cached.until > Date.now() && this.#valid(cached))
        return Promise.resolve(cached.found);

      return this.discover(spec, probe, {}, "catalog");
    }

    // Doctor launches a separate Chrome. For a pinned session only the live stream can verify it.
    if (browserPinned && cached?.found.ready && !this.#pending.has(key) && this.#valid(cached))
      return Promise.resolve(cached.found);

    return this.discover(spec, probe);
  }

  #valid(cached: CachedDiscovery): boolean {
    return !cached.found.installed || Boolean(cached.identity && cached.identity === identity(cached.found.path));
  }

  discover(
    spec: AgentToolSpec,
    probe: AgentToolProbe,
    scope: AgentToolScope = {},
    mode: "runtime" | "refresh" | "catalog" = "runtime",
  ): Promise<DiscoveredAgentTool> {
    const key = discoveryKey(spec, scope) + (mode === "catalog" ? ":catalog" : "");
    const cached = this.#entries.get(key);

    if (mode !== "refresh" && cached && cached.until > Date.now() && this.#valid(cached))
      return Promise.resolve(cached.found);
    const pending = this.#pending.get(key);

    if (pending) return pending;

    const task = discoverAgentTool(spec, probe, scope, mode === "catalog" ? "catalog" : "runtime").then((found) => {
      if (this.#entries.size >= 128) this.#entries.clear();
      this.#entries.set(key, {
        found,
        identity: identity(found.path),
        until: Date.now() + (found.ready || (mode === "catalog" && found.version === spec.version) ? 30_000 : 5_000),
      });

      return found;
    });

    this.#pending.set(key, task);

    const clear = () => {
      this.#pending.delete(key);
    };

    void task.then(clear, clear);

    return task;
  }

  invalidate(tool: AgentTool): void {
    for (const [key, value] of this.#entries) if (value.found.spec.tool === tool) this.#entries.delete(key);
  }
}
