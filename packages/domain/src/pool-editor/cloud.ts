import type { ui } from "@canopy/contracts";
import { infrastructureFor } from "./catalog.ts";

export const automaticImage = "canopy:auto";
export const cloudImageLabel = "Ubuntu 24.04 x64";
export const cloudConnectionLabel = "Automatic SSH tunnel · Paid public IPv4";

export const cloudSetupOptions = [
  { value: "automatic", label: "Automatic" },
  { value: "private", label: "Private network" },
];

export const cloudRateHint = "Rates vary by location and size. Include public IPv4 fees in your estimate.";

export const cloudConnectionHint = "Keep the gateway running so workers can use Canopy’s built-in SSH tunnel.";

export const cloudNetworkHint =
  "Canopy asks checkip.amazonaws.com for the gateway’s public IPv4 address. Workers accept SSH connections only from that address.";

export function automaticCloud(pool: ui.WorkerPool | undefined) {
  return (
    pool?.driver === "external" && pool.image === automaticImage && !!infrastructureFor(pool.infrastructure)?.cloud
  );
}

export function canChooseCloudSetup(config: ui.PoolConfiguration, adapters: string[]) {
  return (
    !config.revision &&
    !!infrastructureFor(config.infrastructure)?.cloud &&
    adapters.includes("cloud-auto") &&
    adapters.includes(config.infrastructure + "-manual")
  );
}

export function configurationInfrastructure(config: ui.PoolConfiguration) {
  const entry = infrastructureFor(config.infrastructure);

  if (!entry?.cloud || !automaticCloud(config.pool)) return entry;

  return {
    ...entry,
    hint: `Canopy sets up each worker on ${cloudImageLabel} with a paid public IPv4 address.`,
    size: entry.cloud.size,
    settings: entry.cloud.settings,
    credentials: entry.cloud.credentials,
  };
}

// Only an explicit setup choice can switch a private pool to a public VM.
export function setManualImage(pool: ui.WorkerPool, image: string) {
  const reserved = pool.driver === "boat" || infrastructureFor(pool.infrastructure)?.cloud;
  pool.image = reserved && image === automaticImage ? "" : image;
}
