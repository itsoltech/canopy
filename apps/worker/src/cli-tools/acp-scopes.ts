import { createHash } from "node:crypto";
import { CliInstallMethod } from "@canopy/contracts";
import type { CliProbe } from "./discovery.ts";
import type { ToolEntry } from "./install-action.ts";

export function sharedResource(resource: string, probe: CliProbe) {
  const prefix = ["prefix:", "file:", "uv:"].find((kind) => resource.startsWith(kind));

  if (!prefix) return resource;
  const path = resource.slice(prefix.length);
  const actual = probe.realpath(path) ?? path;

  return (
    prefix +
    createHash("sha256")
      .update(probe.platform === "win32" ? actual.toLowerCase() : actual)
      .digest("hex")
  );
}

export interface AcpScope {
  readonly resource: string;
  readonly file: string;
  readonly source: string;
}

export function sameInstallation(a: AcpScope, b: AcpScope) {
  return (!!a.resource && a.resource === b.resource) || (!!a.file && a.file === b.file);
}

/** Admissions remember the installation they acquired even if a save rebinds that profile during the turn. */
export class AcpInstallScopes {
  #current: Promise<Map<string, AcpScope>> | undefined;
  readonly #held = new Map<string, AcpScope[]>();

  constructor(
    readonly probe: CliProbe,
    readonly discover: () => Promise<ToolEntry[]>,
    readonly busy: (id: string) => boolean,
  ) {}

  #map(rows: ToolEntry[]) {
    const scopes = new Map<string, AcpScope>();

    for (const row of rows) {
      if (!row.toolId) continue;
      const file = row.method === CliInstallMethod.ACP_REGISTRY ? "" : row.resolvedPath || row.path;
      scopes.set(row.toolId, {
        resource: sharedResource(row.installResource ?? "", this.probe),
        file: file && this.probe.platform === "win32" ? file.toLowerCase() : (file ?? ""),
        source: row.updateSource ?? "",
      });
    }

    return scopes;
  }

  invalidate() {
    this.#current = undefined;
  }

  observe(rows: ToolEntry[]) {
    this.#current ??= Promise.resolve(this.#map(rows));
  }

  async current(fresh = false): Promise<Map<string, AcpScope>> {
    if (fresh) this.invalidate();

    for (;;) {
      const request = (this.#current ??= this.discover().then((rows) => this.#map(rows)));

      const scopes = await request.catch((error) => {
        if (request === this.#current) this.invalidate();
        throw error;
      });

      if (request === this.#current) return scopes;
    }
  }

  /** Called before incrementing this profile's admission counter. */
  forgetIdle(id: string) {
    if (!this.busy(id)) this.#held.delete(id);
  }

  async hold(id: string) {
    const scope = (await this.current()).get(id);

    if (!scope) return undefined;
    const held = this.#held.get(id) ?? [];

    if (!held.some((old) => old.resource === scope.resource && old.file === scope.file)) held.push(scope);
    this.#held.set(id, held);

    return scope;
  }

  busyPeer(scope: AcpScope, current: ReadonlyMap<string, AcpScope>): string | undefined {
    for (const [id, peer] of current) if (sameInstallation(scope, peer) && this.busy(id)) return id;

    for (const [id, held] of this.#held) {
      if (!this.busy(id)) this.#held.delete(id);
      else if (held.some((peer) => sameInstallation(scope, peer))) return id;
    }

    return undefined;
  }
}
