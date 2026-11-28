import { AcpRegistry } from "./registry.ts";

const registry = new AcpRegistry();

export function listAcpRegistryAgents(query: string, signal?: AbortSignal) {
  return registry.list(query, signal);
}

export function installAcpRegistryAgent(dataDir: string, agentId: string, version: string, signal?: AbortSignal) {
  return registry.install(dataDir, agentId, version, signal);
}
