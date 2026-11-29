import type { RemoteDeviceTarget } from "@canopy/contracts";
import { isShareablePhysicalDevice } from "@canopy/domain/device-inventory";
import { objectsOf, str, type JsonObject } from "@canopy/domain/json";
import { listDeviceHosts } from "../core/device-sharing.ts";
import { AGENT_WORKER_ID } from "../core/agent-tools-validation.ts";
import type { GatewayCore } from "../core/core.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { currentLink, DeviceRefusal, type DeviceScope } from "./access.ts";

type ListedHost = Awaited<ReturnType<typeof listDeviceHosts>>[number];

export type DeviceHost = ListedHost & { worker: WorkerConnection };

export interface DeviceChoice {
  host: DeviceHost;
  device: RemoteDeviceTarget;
}

export async function hostsFor(core: GatewayCore, scope: DeviceScope, refresh = false): Promise<DeviceHost[]> {
  const before = new Map(core.link.connections);
  const hosts = await listDeviceHosts(core, scope.source.workerId, scope.projectId, refresh);

  return hosts.flatMap((host) => {
    const worker = before.get(host.workerId);

    return currentLink(core, worker) ? [{ ...host, worker }] : [];
  });
}

export function inspectHosts(current: DeviceHost[], inspected: readonly DeviceHost[], choice?: DeviceChoice) {
  const byWorker = new Map(current.map((host) => [host.worker, host]));

  for (const host of inspected) {
    const now = byWorker.get(host.worker);

    if (!now || now.revision !== host.revision || (choice?.host === host && !grantAllows(now, choice.device)))
      throw new DeviceRefusal("The selected worker's Device grant or connection changed.");
  }
}

export function grantAllows(host: DeviceHost, device: RemoteDeviceTarget): boolean {
  return (
    (device.platform === "ios" && device.kind === "simulator") ||
    (device.platform === "android" && device.kind === "emulator") ||
    (isShareablePhysicalDevice(device) && (host.local || host.physicalDeviceIds.includes(device.id)))
  );
}

export function catalog(hosts: DeviceHost[]) {
  // safeDeviceInventory in the host catalog has already rejected duplicate native IDs.
  return hosts.flatMap(
    (host) => host.inventory?.devices.flatMap((device) => (grantAllows(host, device) ? [{ host, device }] : [])) ?? [],
  );
}

export const publicId = ({ host, device }: DeviceChoice) => `${host.workerId}:${device.id}`;

/** Explicit field projection keeps native sessions, paths, transport metadata and worker credentials off the MCP. */
export function publicDevice(choice: DeviceChoice) {
  const { device, host } = choice;

  return {
    id: publicId(choice),
    name: device.name,
    platform: device.platform,
    kind: device.kind,
    booted: device.booted,
    busy: device.busy,
    worker: host.name,
    local: host.local,
    ...(device.canInstall !== undefined && { canInstall: device.canInstall }),
  };
}

function matches(choice: DeviceChoice, args: JsonObject, fallbackPlatform: string) {
  const { device } = choice;
  // validateRemoteDeviceCall has rejected conflicting selectors.
  const selected = str(args["udid"]) || str(args["serial"]) || str(args["device"]);
  const platform = str(args["platform"]) || (!selected && fallbackPlatform);
  // An unavailable worker's qualified ID must never resolve as a name on another machine.
  const qualified = selected[36] === ":" && AGENT_WORKER_ID.test(selected.slice(0, 36));

  const selectedTarget = qualified
    ? selected.slice(0, 36).toLowerCase() === choice.host.workerId && selected.slice(37) === device.id
    : !selected || selected === device.id || selected === device.name;

  return (
    (!platform || platform === device.platform || (platform === "apple" && device.platform === "ios")) &&
    (!args["udid"] || device.platform === "ios") &&
    (!args["serial"] || device.platform === "android") &&
    selectedTarget
  );
}

export function selectDevice(
  devices: DeviceChoice[],
  args: JsonObject,
  options: { fallbackPlatform: string; boot: boolean; wait: boolean; buildPlatform?: string },
): DeviceChoice {
  const candidates = devices.filter(
    (choice) =>
      (!options.buildPlatform || choice.device.platform === options.buildPlatform) &&
      matches(choice, args, options.buildPlatform || options.fallbackPlatform),
  );

  if ((args["device"] || args["udid"] || args["serial"]) && candidates.length > 1)
    throw new DeviceRefusal("Several devices match that selector. Choose a worker-qualified ID from devices.");

  const rank = ({ device, host }: DeviceChoice) =>
    Number(device.busy) * 8 +
    Number(!device.booted) * 4 +
    Number(Boolean(options.buildPlatform) && device.canInstall !== true) * 2 +
    Number(!host.local);

  const choice = candidates
    .filter(
      ({ device }) =>
        (options.wait || !device.busy) &&
        (device.booted || (options.boot && device.kind !== "device")) &&
        (!options.buildPlatform || device.canInstall !== false),
    )
    .sort((left, right) => rank(left) - rank(right))[0];

  if (!choice)
    throw new DeviceRefusal(
      "No eligible device matches this action. Use devices to inspect shared targets and their availability.",
    );

  return choice;
}

export function requireSelection(choice: DeviceChoice, args: JsonObject) {
  if (!matches(choice, args, ""))
    throw new DeviceRefusal("Release the reserved device before selecting a different target.");
}

export function nativeArguments(choice: DeviceChoice, args: JsonObject): JsonObject {
  requireSelection(choice, args);

  return {
    ...args,
    ...(args["device"] !== undefined && { device: choice.device.id }),
    ...(args["udid"] !== undefined && { udid: choice.device.id }),
    ...(args["serial"] !== undefined && { serial: choice.device.id }),
  };
}

export function discoveryResult(name: string, devices: DeviceChoice[], args: JsonObject) {
  const visible = devices.flatMap((choice) => (matches(choice, args, "") ? [publicDevice(choice)] : []));

  if (name === "devices") return { devices: visible };
  const platforms = [...new Set(visible.map((device) => device.platform))];

  if (name === "doctor") return { available: visible.some((device) => device.booted), platforms, devices: visible };

  return { platforms, devices: visible };
}

export function promptTarget(choice: DeviceChoice, args: JsonObject) {
  const path = str(args["appPath"]);

  const file = path
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/[^\p{L}\p{N} ._()+-]/gu, "")
    .slice(0, 160);

  const app = str(args["app"]);
  const steps = objectsOf(args["steps"]).map((step) => str(step["command"]));

  return {
    worker: choice.host.name,
    device: choice.device.name,
    deviceId: publicId(choice),
    platform: choice.device.platform,
    ...(file && { build: file }),
    ...(app && { app }),
    ...(steps.length && { steps: `${steps.length} · ${steps.join(", ")}` }),
  };
}
