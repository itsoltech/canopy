import { create } from "@bufbuild/protobuf";
import { DeviceInventorySchema, type DeviceInventory, type RemoteDeviceTarget } from "@canopy/contracts";

export const MAX_DEVICE_TARGETS = 64;

/** Includes local daemon startup, the native devices request (90s in 0.21.37) and the session list. */
export const DEVICE_INVENTORY_PROBE_MS = 120_000;
export const DEVICE_DISCOVERY_FAILED = "Could not read devices. Refresh to try again.";
const partial = "Some devices could not be listed.";
const platforms = new Set(["ios", "macos", "android", "harmonyos", "vega", "linux", "web"]);
const kinds = new Set(["device", "simulator", "emulator"]);

const appleUdid = /^(?:[a-f0-9]{40}|[a-f0-9]{8}-[a-f0-9]{16})$/i;
const coreDeviceUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const adbNetworkEndpoint = /:|\._adb(?:-tls-(?:connect|pairing))?\._tcp(?:\.|$)/i;

type Identity = Pick<RemoteDeviceTarget, "id" | "platform" | "kind">;

export function isShareablePhysicalDevice(device: Identity): boolean {
  if (device.kind !== "device") return false;

  // agent-device reports the hardware UDID or the host's native CoreDevice UUID.
  if (device.platform === "ios") return appleUdid.test(device.id) || coreDeviceUuid.test(device.id);

  // adb devices reports network targets by host:port or mDNS service, which can identify a different phone later.
  // Keep USB serials, reserving wireless service and emulator names even without a suffix.
  return (
    device.platform === "android" &&
    /^[a-z0-9][a-z0-9_-]{0,191}$/i.test(device.id) &&
    !/^(?:adb-|emulator-|unknown$)/i.test(device.id)
  );
}

export function isRoutableDevice(device: Identity, local: boolean): boolean {
  if (device.kind === "device")
    return local ? device.platform === "ios" || device.platform === "android" : isShareablePhysicalDevice(device);

  // agent-device also classifies an ADB endpoint starting with "emulator-" as an emulator.
  if (device.platform === "android" && device.kind === "emulator") return local || !adbNetworkEndpoint.test(device.id);

  return device.platform === "ios" && device.kind === "simulator";
}

/** Native UDIDs, Android AVDs and serials (including network-connected ADB devices). */
export const validDeviceId = (id: string) =>
  id.length <= 192 && /^(?:[A-Za-z0-9_]|\[)[A-Za-z0-9._:[\]-]*$/.test(id) && !/^[^:]+:(?:ios|android):/.test(id);

type Target = Pick<RemoteDeviceTarget, "id" | "name" | "platform" | "kind" | "booted" | "busy" | "canInstall">;

interface Inventory {
  devices?: readonly Target[];
  checkedAt?: DeviceInventory["checkedAt"];
  detail?: string;
}

function validTarget(device: Target): boolean {
  return Boolean(
    validDeviceId(device.id) &&
    device.name.trim() &&
    device.name.length <= 128 &&
    !/[\p{Cc}\p{Cf}/\\]/u.test(device.name) &&
    platforms.has(device.platform) &&
    kinds.has(device.kind),
  );
}

/** Bound the report and discard ambiguous identities, untrusted diagnostic text and unknown wire fields. */
export function safeDeviceInventory(value: Inventory) {
  const candidates = value.devices ?? [];
  const observed = value.checkedAt && { seconds: value.checkedAt.seconds, nanos: value.checkedAt.nanos };

  if (candidates.length > MAX_DEVICE_TARGETS * 4)
    return create(DeviceInventorySchema, { ...(observed && { checkedAt: observed }), detail: partial });
  const ids = new Set<string>();
  const ambiguous = new Set<string>();

  for (const target of candidates) {
    if (ids.has(target.id)) ambiguous.add(target.id);
    ids.add(target.id);
  }

  const devices = [];

  for (const target of candidates) {
    if (devices.length === MAX_DEVICE_TARGETS) break;

    if (!validTarget(target) || ambiguous.has(target.id)) continue;
    const { id, name, platform, kind, booted, busy, canInstall } = target;
    devices.push({ id, name, platform, kind, booted, busy, ...(canInstall !== undefined && { canInstall }) });
  }

  return create(DeviceInventorySchema, {
    devices,
    ...(observed && { checkedAt: observed }),
    detail:
      value.detail === DEVICE_DISCOVERY_FAILED
        ? DEVICE_DISCOVERY_FAILED
        : devices.length !== candidates.length || value.detail
          ? partial
          : "",
  });
}
