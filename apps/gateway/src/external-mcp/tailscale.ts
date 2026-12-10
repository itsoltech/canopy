import {
  ADMIN_DNS,
  hasFunnelConfig,
  httpsUrl,
  ownsExclusiveEntry,
  parseServeConfig,
  serveError,
  serveOnArgs,
  serveRootOffArgs,
  serveStatusArgs,
  usedPorts,
  withServeLock,
  type ServeConfig,
  type ServeEntry,
} from "../network/tailscale/serve.ts";
import type { Tailscale } from "../network/tailscale/tailscale.ts";

type Runtime = Pick<Tailscale, "snapshot" | "cli" | "read" | "refresh" | "run">;

type SaveReceipt = (entry: ServeEntry | null) => Promise<void>;

type PlanInput = {
  port: number | null;
  origin: string;
  owned: ServeEntry | null;
  forceNewPort?: boolean;
};

export type TailscalePlan = { state: "starting"; host: string; port: number; origin: string };

export type TailscaleFailure = { state: "error" | "unavailable"; error: string };

const START_PORT = 8448;
const MAX_PORT = 65535;

function failure(cause: Error | undefined): TailscaleFailure {
  return { state: "error", error: cause?.message || "Tailscale Serve failed." };
}

function unavailable(error: string): TailscaleFailure {
  return { state: "unavailable", error };
}

function portConflict(config: ServeConfig, port: number, owned: boolean) {
  if (hasFunnelConfig(config, port))
    return new Error(
      `Tailscale Funnel is configured on port ${port}. Choose another port or remove Funnel from that port.`,
    );

  if (owned)
    return new Error(`The MCP Tailscale Serve entry on port ${port} was changed. Restore it or choose another port.`);

  return new Error(`Port ${port} is already used by another Tailscale Serve entry. Choose another port.`);
}

function assertPort(config: ServeConfig, port: number, owned: ServeEntry | null) {
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) throw new Error("Enter a port from 1 to 65535.");

  if (!usedPorts(config).has(port) || (owned?.port === port && ownsExclusiveEntry(config, owned))) return;
  throw portConflict(config, port, owned?.port === port);
}

function automaticPort(config: ServeConfig, owned: ServeEntry | null) {
  const occupied = usedPorts(config);

  if (owned && ownsExclusiveEntry(config, owned)) occupied.delete(owned.port);

  for (let port = START_PORT; port <= MAX_PORT; port++) {
    if (!occupied.has(port)) return port;
  }

  throw new Error("All automatic Tailscale Serve ports are in use. Choose a port.");
}

export class ExternalMcpTailscale {
  constructor(readonly tailscale: Runtime) {}

  unavailable() {
    const text = this.#disconnected();

    if (text) return { text };
    const snapshot = this.tailscale.snapshot;

    if (!snapshot.magicDns || !snapshot.dnsName)
      return { text: "Turn on MagicDNS in the Tailscale admin console.", adminUrl: ADMIN_DNS };

    if (!snapshot.certDomains.includes(snapshot.dnsName))
      return { text: "Turn on HTTPS certificates in the Tailscale admin console.", adminUrl: ADMIN_DNS };

    return { text: "" };
  }

  async plan(input: PlanInput): Promise<TailscalePlan | TailscaleFailure> {
    try {
      await this.tailscale.read();
      const { text } = this.unavailable();

      if (text) return unavailable(text);
      const host = this.tailscale.snapshot.dnsName;
      const config = await this.#config();
      const saved = URL.parse(input.origin);
      const receipt = input.port === null && !input.forceNewPort ? input.owned : null;
      const previousHost = saved?.hostname ?? receipt?.host;
      const previousPort = saved ? Number(saved.port || 443) : receipt?.port;
      this.#assertHost(host, previousHost);
      const preferredPort = input.forceNewPort ? undefined : previousPort;
      const port = input.port ?? preferredPort ?? automaticPort(config, input.owned);
      assertPort(config, port, input.owned);

      return { state: "starting", host, port, origin: httpsUrl(host, port) };
    } catch (cause) {
      return failure(cause instanceof Error ? cause : undefined);
    }
  }

  apply(
    plan: TailscalePlan,
    localPort: number,
    owned: ServeEntry | null,
    save: SaveReceipt,
  ): Promise<{ state: "on" } | TailscaleFailure> {
    return withServeLock(this.tailscale, async () => {
      try {
        await this.tailscale.read();
        const { text } = this.unavailable();

        if (text) return unavailable(text);
        this.#assertHost(this.tailscale.snapshot.dnsName, plan.host);
        const entry = { host: plan.host, port: plan.port, target: `http://127.0.0.1:${localPort}` };
        const config = await this.#config();
        assertPort(config, entry.port, owned);

        if (owned && ownsExclusiveEntry(config, owned)) {
          if (owned.host === entry.host && owned.port === entry.port && owned.target === entry.target)
            return { state: "on" };

          await this.#remove(owned, save);
          owned = null;
        }

        return await this.#install(entry, owned, save);
      } catch (cause) {
        return failure(cause instanceof Error ? cause : undefined);
      }
    });
  }

  disable(owned: ServeEntry | null, save: SaveReceipt): Promise<{ state: "off" } | TailscaleFailure> {
    return withServeLock(this.tailscale, async () => {
      if (!owned) return { state: "off" };

      try {
        await this.tailscale.read();
        const text = this.#disconnected();

        if (text) return unavailable(text);
        await this.#remove(owned, save);

        return { state: "off" };
      } catch (cause) {
        return failure(cause instanceof Error ? cause : undefined);
      }
    });
  }

  #disconnected() {
    if (this.tailscale.snapshot.state !== "connected") return "Connect this computer to Tailscale first.";

    if (!this.tailscale.cli) return "Install the Tailscale command-line tool to manage Serve.";

    return "";
  }

  #assertHost(host: string, previous: string | undefined) {
    if (previous && host !== previous)
      throw new Error("This computer's MagicDNS name changed. Reconfigure Tailnet access to use its new name.");
  }

  async #config() {
    const result = await this.tailscale.run(serveStatusArgs(), 5000);

    if (!result.ok) throw new Error(serveError(result.stderr || result.stdout));
    const config = parseServeConfig(result.stdout);

    if (!config) throw new Error("Tailscale Serve answered in a way Canopy doesn't understand.");

    return config;
  }

  async #install(
    entry: ServeEntry,
    previous: ServeEntry | null,
    save: SaveReceipt,
  ): Promise<{ state: "on" } | TailscaleFailure> {
    await this.tailscale.refresh();
    const { text } = this.unavailable();

    if (text) return unavailable(text);
    this.#assertHost(this.tailscale.snapshot.dnsName, entry.host);
    assertPort(await this.#config(), entry.port, null);

    // Keep the intended mapping if the gateway stops or the CLI times out after updating tailscaled.
    await save(entry);
    const before = await this.#config();

    if (usedPorts(before).has(entry.port)) {
      await save(previous);
      throw portConflict(before, entry.port, false);
    }

    const written = await this.tailscale.run(serveOnArgs(entry.port, entry.target));
    const after = await this.#config();

    if (ownsExclusiveEntry(after, entry)) return { state: "on" };

    if (usedPorts(after).has(entry.port)) throw portConflict(after, entry.port, true);

    if (!written.ok) throw new Error(serveError(written.stderr || written.stdout));

    throw new Error(`Tailscale Serve did not publish the MCP server on port ${entry.port}.`);
  }

  async #remove(entry: ServeEntry, save: SaveReceipt) {
    await this.tailscale.refresh();
    const text = this.#disconnected();

    if (text) throw new Error(text);
    const before = await this.#config();

    if (usedPorts(before).has(entry.port)) {
      if (!ownsExclusiveEntry(before, entry)) throw portConflict(before, entry.port, true);
      this.#assertHost(this.tailscale.snapshot.dnsName, entry.host);
      const removed = await this.tailscale.run(serveRootOffArgs(entry.port));
      const after = await this.#config();

      if (usedPorts(after).has(entry.port)) {
        if (!ownsExclusiveEntry(after, entry)) throw portConflict(after, entry.port, true);

        if (!removed.ok) throw new Error(serveError(removed.stderr || removed.stdout));

        throw new Error(`Tailscale Serve did not remove the MCP server on port ${entry.port}.`);
      }
    }

    await save(null);
  }
}
