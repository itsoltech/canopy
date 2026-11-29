import { gte, valid } from "semver";

/** The managed Pi distribution pins both the OpenMA ACP adapter and its compatible Pi engine. */
export function parsePiAcpVersion(version: string) {
  const match = /^(\d+\.\d+\.\d+)\+pi\.(\d+\.\d+\.\d+)$/.exec(version);
  const adapter = match?.[1];
  const engine = match?.[2];

  if (adapter && engine && valid(adapter) === adapter && valid(engine) === engine) return { adapter, engine };

  return undefined;
}

export function validAcpVersion(agentId: string, version: string): boolean {
  if (!version || version.length > 128) return false;

  return valid(version) === version || (agentId === "pi" && parsePiAcpVersion(version) !== undefined);
}

/** A queued update is satisfied only when every versioned component has reached its target. */
export function reachedAcpVersion(agentId: string, current: string, target: string): boolean {
  if (!validAcpVersion(agentId, current) || !validAcpVersion(agentId, target)) return false;

  if (agentId === "pi") {
    const from = parsePiAcpVersion(current);
    const to = parsePiAcpVersion(target);

    if (from || to) return !!from && !!to && gte(from.adapter, to.adapter) && gte(from.engine, to.engine);
  }

  return gte(current, target);
}

export function isAcpUpdate(agentId: string, current: string, target: string): boolean {
  return current !== target && reachedAcpVersion(agentId, target, current);
}
