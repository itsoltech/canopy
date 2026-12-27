import type { ui } from "@canopy/contracts";
import { Option } from "effect";
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { InvalidError } from "../errors.ts";
import { automaticMachines, infrastructures } from "./configuration-fields.ts";
import { dockerInput } from "./docker-input.ts";
import type { ManagedAccess } from "./driver.ts";
import { decodeManagedTemplate, resolveTemplate } from "./templates.ts";

function adapterPath(filename: string) {
  const directory = process.env["CANOPY_POOL_ADAPTER_DIR"] ?? "/usr/local/libexec/canopy";

  if (!isAbsolute(directory))
    throw new InvalidError("The pool adapter directory is invalid. Set an absolute path on the gateway.");

  return join(directory, filename);
}

// Discovery is separate from parsing. A missing executable must not hide a saved pool.
function installedPrograms(): string[] {
  const available: string[] = [];

  for (const [name, { adapter }] of infrastructures) {
    if (!adapter) continue;

    try {
      const path = adapterPath(adapter);

      if (!statSync(path).isFile()) continue;
      accessSync(path, constants.X_OK);
      available.push(name);
    } catch {
      // The operator may have installed only a subset of the adapters.
    }
  }

  return available;
}

export function availableAdapters(): string[] {
  const manual = installedPrograms()
    .filter((id) => automaticMachines.has(id))
    .map((id) => id + "-manual");

  return ["ec2", "hetzner", "daytona", "e2b", "kubernetes", "proxmox", "cloud-auto", ...manual];
}

export function requireAdapter(access?: ManagedAccess) {
  if (
    access &&
    infrastructures.get(access.infrastructure)?.adapter &&
    !access.builtin &&
    !installedPrograms().includes(access.infrastructure)
  )
    throw new InvalidError("The pool adapter is missing. Restore the original adapter on the gateway.");
}

function checkDestination(access: ManagedAccess, stored: ManagedAccess, supplied: Record<string, string>) {
  const { infrastructure, settings, credentials } = access;

  if (
    infrastructure === "kubernetes" &&
    !Object.hasOwn(supplied, "apiKey") &&
    (settings["server"] !== stored.settings["server"] ||
      credentials["caCertificate"] !== stored.credentials["caCertificate"])
  )
    throw new InvalidError("The Kubernetes server or CA certificate changed. Enter the API token again.");

  if (
    infrastructure === "proxmox" &&
    !Object.hasOwn(supplied, "identity") &&
    (["host", "port", "user"].some((key) => settings[key] !== stored.settings[key]) ||
      credentials["knownHosts"] !== stored.credentials["knownHosts"])
  )
    throw new InvalidError("The Proxmox connection changed. Enter the SSH private key again.");
}

// URL accepts punctuation in hostnames that the adapters cannot use for enrollment.
function adapterOrigin(value: string) {
  const { hostname, origin } = new URL(value);

  if (!/^(?:[a-z\d.-]+|\[[a-f\d:]+\])$/.test(hostname))
    throw new InvalidError("The server address is invalid. Use a DNS name or IP address.");

  return origin;
}

export function configurationInput(input: ui.PoolConfiguration, stored?: ManagedAccess, legacy = false) {
  const { pool, infrastructure, gatewayUrl, fingerprint } = input;
  const automatic = pool?.image === "canopy:auto" && automaticMachines.has(infrastructure);
  const fields = (automatic ? automaticMachines : infrastructures).get(infrastructure);
  const builtin = Boolean(fields?.adapter && !legacy && (automatic || !automaticMachines.has(infrastructure)));

  if (
    automatic !== (input.connectionMode === "tunnel") ||
    (automatic && (gatewayUrl !== "https://127.0.0.1:9443" || fingerprint || legacy))
  )
    throw new InvalidError("Use the built-in connection for automatic cloud workers.");

  if (stored && Boolean(stored.builtin) !== builtin)
    throw new InvalidError("Create a new pool to change how Canopy prepares workers.");

  if (!pool || !fields || pool.driver !== (fields.adapter ? "external" : infrastructure))
    throw new InvalidError("The pool settings don’t match the infrastructure. Check the infrastructure selection.");

  if (stored && stored.infrastructure !== infrastructure)
    throw new InvalidError("The pool uses different infrastructure. Create a new pool to change it.");

  // Select only template inputs. The operator controls the executable, even when reading from storage.
  const decoded = Option.getOrUndefined(
    decodeManagedTemplate({
      id: pool.id,
      name: pool.name,
      driver: pool.driver,
      provider: pool.provider,
      profileId: pool.profileId,
      gatewayUrl,
      ...(fingerprint && { fingerprint }),
      projectIds: pool.projectIds,
      image: pool.image,
      ...(pool.size && { size: pool.size }),
      cpus: pool.cpus,
      memoryMb: pool.memoryMb,
      ttlMinutes: pool.ttlMinutes,
      hourlyUsd: pool.hourlyUsd,
      runSetup: pool.runSetup,
      allowAutomation: pool.allowAutomation,
      ...(fields.adapter && !builtin && { command: adapterPath(fields.adapter) }),
    }),
  );

  if (!decoded)
    throw new InvalidError("The worker pool configuration is invalid. Check the pool details, connection and limits.");
  const template = resolveTemplate(decoded, "This pool", true);

  if (input.connectionMode === "tailscale") template.tailscale = true;

  if (infrastructure === "docker") return { template, access: dockerInput(input, stored) };

  if (fields.adapter && template.gatewayUrl) adapterOrigin(template.gatewayUrl);

  if (fields.adapter && (!fields.image?.test(template.image) || Boolean(template.size) !== Boolean(fields.needsSize)))
    throw new InvalidError("The image or size doesn’t match the infrastructure. Check the image and size.");

  const settings = { ...input.settings };
  const credentials = { ...stored?.credentials, ...input.credentials };

  if (Object.keys(settings).some((key) => !Object.hasOwn(fields.settings, key)))
    throw new InvalidError("The pool contains an unsupported setting. Check the infrastructure settings.");

  for (const [key, valid] of Object.entries(fields.settings)) {
    const value = settings[key];

    if (!value || value.length > 2048 || !valid(value))
      throw new InvalidError("The infrastructure settings are incomplete or invalid. Check the connection details.");
  }

  if (settings["server"]) settings["server"] = adapterOrigin(settings["server"]);

  if (Object.keys(credentials).some((key) => !Object.hasOwn(fields.credentials, key)))
    throw new InvalidError("The pool contains an unsupported credential. Check the infrastructure credentials.");

  if (credentials["sessionToken"] === "") delete credentials["sessionToken"];

  for (const [key, valid] of Object.entries(fields.credentials)) {
    const value = credentials[key];

    if (key === "sessionToken" && value === undefined) continue;

    if (!value || !valid(value))
      throw new InvalidError("The pool credentials are incomplete or invalid. Check the infrastructure credentials.");
  }

  const access: ManagedAccess = { infrastructure, settings, credentials, ...(builtin && { builtin }) };

  if (stored) checkDestination(access, stored, input.credentials);

  return { template, access };
}
