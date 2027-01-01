import { applyPoolRoute } from "./tailscale.ts";
import { dockerFields } from "./docker.ts";
import { parseUrl } from "./url.ts";
import type { ui } from "@canopy/contracts";
import { driverFor, infrastructureFor, type PublicField } from "./catalog.ts";
import { automaticCloud, automaticImage, canChooseCloudSetup, configurationInfrastructure } from "./cloud.ts";

export function infrastructureName(id: string): string {
  return infrastructureFor(id)?.name ?? (id === "external" ? "External" : id);
}

// The colon is not valid in a saved snapshot name. Older gateways reject this mode.
export const boatAutoImage = automaticImage;

// Keep the machine presets in sync with the gateway's Boat template defaults.
export const boatSizes = [
  { value: "small", label: "Small", cpus: 2, hourlyUsd: 0.018 },
  { value: "default", label: "Default", cpus: 4, hourlyUsd: 0.036 },
  { value: "large", label: "Large", cpus: 8, hourlyUsd: 0.072 },
  { value: "xlarge", label: "Extra large", cpus: 16, hourlyUsd: 0.2 },
].map((size) => ({ ...size, memoryMb: size.cpus * 2048 }));

export function selectBoatSize(pool: ui.WorkerPool, size: string) {
  const preset = boatSizes.find((option) => option.value === size);

  if (!preset || pool.size === size) return;
  pool.size = size;
  pool.cpus = preset.cpus;
  pool.memoryMb = preset.memoryMb;
  pool.hourlyUsd = preset.hourlyUsd;
}

export function selectInfrastructure(
  config: ui.PoolConfiguration,
  id: string,
  snapshot: ui.WorkerPoolsSnapshot,
  setup?: string,
) {
  const { pool } = config;
  const entry = infrastructureFor(id);
  const { adapters, connectionDefaults } = snapshot;

  if (!entry || !pool || config.revision) return;

  const wasAutomatic = automaticCloud(pool);

  if (config.infrastructure === id) {
    if (!setup || !canChooseCloudSetup(config, adapters) || wasAutomatic === (setup === "automatic")) return;
  } else if (setup) return;

  const cloud = setup !== "private" && adapters.includes("cloud-auto") ? entry.cloud : undefined;

  config.infrastructure = id;
  config.settings = {};
  config.credentials = {};
  config.storedCredentials = [];

  for (const setting of cloud?.settings ?? entry.settings) {
    if (setting.initial) config.settings[setting.key] = setting.initial;
  }

  pool.dockerHost = "";
  pool.dockerTarget = "";
  pool.driver = driverFor(id);
  pool.infrastructure = id;
  pool.image = cloud ? automaticImage : "";
  pool.size = cloud?.size.initial ?? "";
  pool.cpus = 2;
  pool.memoryMb = 4096;
  pool.hourlyUsd = cloud?.hourlyUsd ?? 0;
  pool.runSetup = false;

  if (id === "boat") {
    selectBoatSize(pool, "default");

    if (adapters.includes("boat-fork")) pool.image = boatAutoImage;
  }

  if (cloud || wasAutomatic) {
    if (pool.policy) {
      pool.policy.lifecycle = cloud ? "ephemeral" : "suspend";
      pool.policy.minReady = 0;
    }

    config.connectionMode = cloud ? "tunnel" : adapters.includes("pool-tailscale") ? "auto" : "";
    applyPoolRoute(config, connectionDefaults);
  } else if (config.connectionMode === "auto") applyPoolRoute(config, connectionDefaults);
}

function privateNetwork(value: string) {
  const [address, bits] = value.split("/");

  if (!address || !bits) return false;
  const octets = address.split(".");

  if (octets.some((part) => Number(part) > 255 || String(Number(part)) !== part)) return false;
  const [first, second = 0] = octets.map(Number);
  const prefix = Number(bits);
  const network = octets.reduce((total, part) => total * 256 + Number(part), 0);

  if (prefix > 32 || network % 2 ** (32 - prefix) !== 0) return false;

  return (
    (first === 10 && prefix >= 8) ||
    (first === 172 && second >= 16 && second <= 31 && prefix >= 12) ||
    (first === 192 && second === 168 && prefix >= 16)
  );
}

const fieldLimits = new Map([
  ["image", 512],
  ["size", 64],
]);

export function publicFieldError(field: PublicField, value: string): string {
  const { key, label, pattern, example } = field;

  if (!value) return `“${label}” is empty. Enter a value to continue.`;

  const limit = fieldLimits.get(key) ?? 2048;

  if (value.length > limit) return `“${label}” is too long. Use up to ${limit.toLocaleString()} characters.`;

  if (!pattern.test(value)) return `Check “${label}”. Use the format ${example}.`;

  if (key === "networkCidr" && !privateNetwork(value))
    return "Enter a private IPv4 network in CIDR notation, such as 10.80.1.0/24.";

  if ((key === "diskGiB" || key === "network") && !Number.isSafeInteger(Number(value)))
    return `“${label}” is too large. Check the number and try again.`;

  if (key === "host" && value.includes(":") && !parseUrl(`https://[${value}]`))
    return "Enter the host name or IP address without a port.";

  if (key === "port" && Number(value) > 65535) return "Enter a port from 1 to 65,535.";

  if (key === "server") {
    const url = parseUrl(value);

    if (!url || url.port === "0") return "Enter the HTTPS address of the Kubernetes API server.";
  }

  return "";
}

function resourcesError(pool: ui.WorkerPool) {
  if (pool.driver === "boat") {
    const preset = boatSizes.find((option) => option.value === pool.size);

    if (!preset || preset.cpus !== pool.cpus || preset.memoryMb !== pool.memoryMb) return "Choose a Boat machine size.";
  }

  if (!Number.isInteger(pool.cpus) || pool.cpus < 1 || pool.cpus > 256)
    return "Enter a whole number from 1 to 256 for the CPU count.";

  if (!Number.isInteger(pool.memoryMb) || pool.memoryMb < 256 || pool.memoryMb > 1_048_576)
    return "Enter a whole number from 256 to 1,048,576 for memory in MiB.";

  if (!Number.isFinite(pool.hourlyUsd) || pool.hourlyUsd < 0 || pool.hourlyUsd > 10_000)
    return "Enter an hourly rate from 0 to 10,000 USD.";

  return "";
}

export function infrastructureError(config: ui.PoolConfiguration, adapters: string[]): string {
  const { pool, settings, credentials, storedCredentials } = config;
  const entry = configurationInfrastructure(config);

  if (!entry || !pool || pool.driver !== driverFor(entry.id)) return "Choose where to run workers.";

  if (pool.driver === "external" && !adapters.includes(entry.id))
    return config.revision
      ? "This infrastructure is unavailable. Ask the gateway operator to restore access."
      : "This infrastructure is unavailable. Choose another option in Infrastructure.";

  const cloud = automaticCloud(pool);

  if (cloud && !adapters.includes("cloud-auto"))
    return "Automatic setup is unavailable. Update Canopy on the gateway and reopen the pool.";

  if (
    entry.cloud &&
    !cloud &&
    !config.revision &&
    adapters.includes("cloud-auto") &&
    !canChooseCloudSetup(config, adapters)
  )
    return "Private network setup is unavailable. Reopen the wizard to use automatic setup.";

  const automatic = pool.driver === "boat" && pool.image === boatAutoImage;

  if (automatic && !adapters.includes("boat-fork"))
    return "Automatic Boat setup is unavailable. Update Canopy on the gateway and reopen the pool.";

  if (automatic && pool.runSetup) return "Turn off the setup script for automatic Boat workers.";
  const imageError = automatic || cloud ? "" : publicFieldError(entry.image, pool.image);

  if (imageError) return imageError;

  if (entry.size) {
    const sizeError = publicFieldError(entry.size, pool.size);

    if (sizeError) return sizeError;
  }

  const fields = entry.id === "docker" ? dockerFields(config) : entry;

  for (const field of fields.settings) {
    const error = publicFieldError(field, settings[field.key] ?? "");

    if (error) return error;
  }

  const error = resourcesError(pool);

  if (error) return error;

  for (const { key, label, multiline } of fields.credentials) {
    const value = credentials[key];

    if (value === undefined && storedCredentials.includes(key)) continue;

    if (key === "sessionToken" && !value) continue;

    if (!value?.trim()) return `“${label}” is missing. Enter the credential to continue.`;

    if (!multiline && !/^[!-~]{1,4096}$/.test(value))
      return `Check “${label}”. Use up to 4,096 printable ASCII characters without spaces or line breaks.`;

    if (multiline && (new TextEncoder().encode(value).length > 65_536 || !/^[\t\r\n\P{Cc}]+$/u.test(value)))
      return `Check “${label}”. Paste up to 64 KiB of plain text.`;

    if (
      (key === "caCertificate" || key === "clientCertificate") &&
      !value.trim().startsWith("-----BEGIN CERTIFICATE-----")
    )
      return "Paste the complete certificate in PEM format.";

    if (entry.id === "hetzner" && key === "apiKey" && !/^[a-z\d]+$/i.test(value))
      return "Check the Hetzner project token. Use letters and digits only.";

    if (cloud && key === "accessKeyId" && !/^[a-z\d]+$/i.test(value))
      return "Check the AWS access key ID. Use letters and digits only.";
  }

  return "";
}
