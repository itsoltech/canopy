import { parseUrl } from "./url.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { automationForSave } from "./automation.ts";

export function newConfiguration() {
  return create(ui.PoolConfigurationSchema, {
    infrastructure: "docker",
    pool: {
      driver: "docker",
      infrastructure: "docker",
      cpus: 2,
      memoryMb: 4096,
      ttlMinutes: 60,
      policy: { maxRunning: 1, idleMinutes: 10, retentionDays: 7, lifecycle: "suspend" },
    },
  });
}

export function suggestId(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 63)
    .replace(/^-|-$/g, "");
}

export function poolError(pool: ui.WorkerPool, allProjects: boolean, existing: ui.WorkerPool[], editing: boolean) {
  if (!pool.name.trim()) return "Enter a pool name.";

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pool.id) || pool.id.length > 63)
    return "Use lowercase letters, numbers and single hyphens between words for the pool ID.";

  if (!editing && existing.some((item) => item.id === pool.id)) return "Pool ID already in use. Choose another ID.";

  if (!allProjects && !pool.projectIds.length) return "Choose at least one project or allow all projects.";

  if (!allProjects && pool.projectIds.length > 256) return "Choose up to 256 projects.";

  return "";
}

export function connectionError(config: ui.PoolConfiguration, profiles: ui.PoolProfile[]) {
  const { pool, gatewayUrl, fingerprint } = config;

  if (!pool || !profiles.some((profile) => profile.provider === pool.provider && profile.profileId === pool.profileId))
    return "Choose an agent profile with a shared API endpoint.";
  const url = parseUrl(gatewayUrl.trim());

  if (!/^https:\/\/[^\s/?#@\\]+\/?$/i.test(gatewayUrl.trim()) || !url || url.port === "0")
    return "Enter an HTTPS gateway address without a path, login or query.";

  if (fingerprint.trim() && !/^[a-f\d]{2}(?:[: -]?[a-f\d]{2}){31}$/i.test(fingerprint.trim()))
    return "Enter a SHA-256 fingerprint with 64 hexadecimal digits.";

  if (!Number.isInteger(pool.ttlMinutes) || pool.ttlMinutes < 5 || pool.ttlMinutes > 1440)
    return "Enter a whole number from 5 to 1,440 for the runtime limit.";

  return "";
}

export function profileLabel(profile: ui.PoolProfile) {
  const provider = profile.provider === "codex" ? "Codex" : "Claude";

  return [provider, profile.label !== profile.profileId && profile.label, profile.profileId]
    .filter(Boolean)
    .join(" · ");
}

export function submission(config: ui.PoolConfiguration, allProjects: boolean) {
  const pool = config.pool;

  if (!pool?.policy) throw new Error("Missing pool policy.");

  return {
    ...config,
    gatewayUrl: config.gatewayUrl.trim(),
    fingerprint: config.fingerprint.trim(),
    storedCredentials: [],
    pool: {
      ...pool,
      name: pool.name.trim(),
      projectIds: allProjects ? [] : pool.projectIds,
      policy: {
        ...pool.policy,
        poolId: pool.id,
        automation: automationForSave(pool.policy.automation, pool.allowAutomation),
      },
    },
  };
}
