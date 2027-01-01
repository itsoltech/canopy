import { applyPoolRoute, poolUsesTailscale } from "./tailscale.ts";
import { parseUrl } from "./url.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { automationForSave } from "./automation.ts";
import { automaticCloud } from "./cloud.ts";

export function withConnectionDefaults(config: ui.PoolConfiguration, snapshot: ui.WorkerPoolsSnapshot) {
  const { pool } = config;
  const profile = snapshot.profiles.length === 1 ? snapshot.profiles[0] : undefined;
  const defaults = snapshot.connectionDefaults;

  // An existing pool may have deliberately deferred granting access to the profile’s secrets.
  if (!config.revision && pool && !pool.provider && !pool.profileId && profile) {
    pool.provider = profile.provider;
    pool.profileId = profile.profileId;
  }

  if (automaticCloud(pool)) config.connectionMode = "tunnel";
  else if (snapshot.adapters.includes("pool-tailscale") && !config.revision) config.connectionMode = "auto";

  if (
    config.connectionMode === "auto" ||
    config.connectionMode === "tailscale" ||
    config.connectionMode === "tunnel" ||
    (!config.gatewayUrl && !config.fingerprint && defaults)
  )
    applyPoolRoute(config, defaults);

  return config;
}

export function changeGateway(config: ui.PoolConfiguration, value: string, defaults?: ui.PoolConnectionDefaults) {
  config.gatewayUrl = value;
  config.fingerprint = defaults && value.trim() === defaults.gatewayUrl ? defaults.fingerprint : "";
}

export function connectionMissing(config: ui.PoolConfiguration) {
  return !config.pool?.profileId || !config.gatewayUrl.trim();
}

export function deferredConnectionHint(config: ui.PoolConfiguration) {
  if (config.pool?.profileId)
    return "You can save now. Set up the gateway connection before testing or enabling the pool.";

  if (config.gatewayUrl.trim()) return "You can save now. Add an agent profile before testing or enabling the pool.";

  return "You can save now. Set up an agent profile and gateway connection before testing or enabling the pool.";
}

export function newConfiguration(snapshot: ui.WorkerPoolsSnapshot) {
  return withConnectionDefaults(
    create(ui.PoolConfigurationSchema, {
      infrastructure: "docker",
      pool: {
        driver: "docker",
        infrastructure: "docker",
        cpus: 2,
        memoryMb: 4096,
        ttlMinutes: 60,
        policy: { maxRunning: 1, idleMinutes: 10, retentionDays: 7, lifecycle: "suspend" },
      },
    }),
    snapshot,
  );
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

export function connectionError(config: ui.PoolConfiguration, snapshot: ui.WorkerPoolsSnapshot) {
  const { pool, gatewayUrl, fingerprint } = config;

  if (!pool) return "Missing pool settings. Reopen the pool.";
  const required = !snapshot.connectionDefaults || pool.policy?.enabled;

  if (
    (required || pool.provider || pool.profileId) &&
    !snapshot.profiles.some((profile) => profile.provider === pool.provider && profile.profileId === pool.profileId)
  )
    return "Choose a Codex or Claude profile with a shared API key.";

  if (poolUsesTailscale(config, snapshot)) {
    if (!snapshot.adapters.includes("pool-tailscale"))
      return "Automatic Tailscale setup is unavailable. Update Canopy on the gateway.";

    if (!snapshot.connectionDefaults?.tailscaleRevision)
      return "Set up Tailscale for worker pools or choose a direct connection.";

    if (required && !gatewayUrl) return "Connect the gateway to Tailscale and allow Tailscale in Network access.";
  }

  const url = parseUrl(gatewayUrl.trim());

  if (
    (required || gatewayUrl.trim() || fingerprint.trim()) &&
    (!/^https:\/\/[^\s/?#@\\]+\/?$/i.test(gatewayUrl.trim()) || !url || url.port === "0")
  )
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

export function submission(config: ui.PoolConfiguration, allProjects: boolean, snapshot: ui.WorkerPoolsSnapshot) {
  const pool = config.pool;

  if (!pool?.policy) throw new Error("Missing pool policy.");

  return {
    ...config,
    // If the shared secret disappears between review and save, never fall back to a direct connection.
    connectionMode: poolUsesTailscale(config, snapshot) ? "tailscale" : config.connectionMode,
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
