import { create } from "@bufbuild/protobuf";
import { DeviceSharingSchema, type DeviceSharing } from "@canopy/contracts";
import { validDeviceId } from "@canopy/domain/device-inventory";
import { Code, ConnectError } from "@connectrpc/connect";
import type { SharingSave } from "../store/device-sharing.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";

export function validDeviceSharing(sharing: DeviceSharing): DeviceSharing {
  if (sharing.projectIds.length > 256 || sharing.projectIds.some((id) => !AGENT_WORKER_ID.test(id)))
    throw new ConnectError("Choose valid projects for device sharing", Code.InvalidArgument);

  if (sharing.physicalDeviceIds.length > 128 || sharing.physicalDeviceIds.some((id) => !validDeviceId(id)))
    throw new ConnectError("Choose valid physical devices for sharing", Code.InvalidArgument);

  return create(DeviceSharingSchema, {
    projectIds: [...new Set(sharing.projectIds.map((id) => id.toLowerCase()))].sort(),
    physicalDeviceIds: [...new Set(sharing.physicalDeviceIds)].sort(),
    noProject: sharing.noProject,
    allProjects: sharing.allProjects,
  });
}

export function sharingChanged(result: SharingSave): boolean {
  switch (result) {
    case "missing":
      throw new ConnectError("worker not found", Code.NotFound);
    case "conflict":
      throw new ConnectError("Device sharing changed. Refresh and reapply your selection.", Code.Aborted);
    case "project":
      throw new ConnectError("Choose active projects owned by this account", Code.InvalidArgument);
    case "device":
      throw new ConnectError(
        "Choose a physical iOS or Android device with a stable native ID currently reported by this worker",
        Code.FailedPrecondition,
      );
    case "unsupported":
      throw new ConnectError("Update this worker to share devices", Code.FailedPrecondition);
    default:
      return result === "changed";
  }
}
