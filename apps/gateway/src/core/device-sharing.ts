import { create } from "@bufbuild/protobuf";
import { DeviceInventorySchema, type DeviceInventory } from "@canopy/contracts";
import { isRoutableDevice } from "@canopy/domain/device-inventory";
import { REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { deviceHostRows, readDeviceSharing, type DeviceHostRow } from "../store/device-sharing.ts";

export interface DeviceHost {
  workerId: string;
  name: string;
  local: boolean;
  revision: string;
  inventory: DeviceInventory | undefined;
  physicalDeviceIds: readonly string[];
}

async function eligible(
  core: GatewayCore,
  sourceWorkerId: string,
  projectId: string | null,
  remoteOnly: boolean,
): Promise<readonly DeviceHostRow[]> {
  if (!AGENT_WORKER_ID.test(sourceWorkerId) || (projectId !== null && !AGENT_WORKER_ID.test(projectId))) return [];
  const source = core.link.connections.get(sourceWorkerId);

  if (
    !source?.isOpen ||
    source.registrationEpoch === undefined ||
    !source.hello.capabilities.includes(REMOTE_DEVICE_CAPABILITY)
  )
    return [];
  const { instanceId, userId } = core[coreState].options;
  const epoch = source.registrationEpoch;

  const rows = await core[coreState].actions.run(
    deviceHostRows({ owner: userId, instanceId, sourceWorkerId, epoch, projectId, remoteOnly }),
  );

  return core.link.connections.get(sourceWorkerId) === source && source.isOpen ? rows : [];
}

/** A shared host may reconnect after the originating turn has already mounted its MCP server. */
export async function hasDeviceSharing(
  core: GatewayCore,
  sourceWorkerId: string,
  projectId: string | null,
): Promise<boolean> {
  return (await eligible(core, sourceWorkerId, projectId, true)).length > 0;
}

export async function listDeviceHosts(
  core: GatewayCore,
  sourceWorkerId: string,
  projectId: string | null,
  refresh = false,
): Promise<DeviceHost[]> {
  const rows = await eligible(core, sourceWorkerId, projectId, false);
  const inventories = core.agentTools.inventories;
  const stale = [];
  const hosts: DeviceHost[] = [];

  for (const row of rows) {
    const link = core.link.connections.get(row.id);

    if (
      !link ||
      !inventories.pinned(link) ||
      row.epoch !== link.registrationEpoch?.toString() ||
      row.instance !== core[coreState].options.instanceId
    )
      continue;
    const local = row.id === sourceWorkerId;
    const inventory = inventories.cached(link);

    if (refresh && !inventory) stale.push(link);
    const physicalDeviceIds = readDeviceSharing(row.policy).physicalDeviceIds;

    hosts.push({
      workerId: row.id,
      name: row.name,
      local,
      revision: row.revision,
      physicalDeviceIds,
      inventory:
        inventory &&
        create(DeviceInventorySchema, {
          ...inventory,
          devices: inventory.devices.filter(
            (device) =>
              local ||
              (isRoutableDevice(device, false) && (device.kind !== "device" || physicalDeviceIds.includes(device.id))),
          ),
        }),
    });
  }

  if (stale.length) {
    for (let i = 0; i < stale.length; i += 4)
      await Promise.all(stale.slice(i, i + 4).map((link) => inventories.refresh(link)));

    // Re-read the grants and both epochs after asynchronous work on the target links.
    return listDeviceHosts(core, sourceWorkerId, projectId);
  }

  return hosts;
}
