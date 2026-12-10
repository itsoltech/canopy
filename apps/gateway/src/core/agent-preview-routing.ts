import { runDatabase } from "../database-runner.ts";
import { setTimeout as delay } from "node:timers/promises";
import { create, toBinary } from "@bufbuild/protobuf";
import {
  AgentPreviewEventSchema,
  AgentPreviewTargetSchema,
  AgentTool,
  type AgentPreviewEvent,
  type RunAgentTool,
  type ui,
} from "@canopy/contracts";
import { REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { moduleDisabledMessage, ownerModuleEnabled } from "../store/module-access.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { checkScope, readScope } from "../remote-devices/access.ts";
import { grantAllows, hostsFor, inspectHosts, type DeviceHost } from "../remote-devices/catalog.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { listDeviceHosts } from "./device-sharing.ts";
import { getRemoteDevices } from "./remote-devices.ts";

type DeviceLease = NonNullable<Awaited<ReturnType<ReturnType<typeof getRemoteDevices>["preview"]>>>;

export interface PreviewRoute {
  source: WorkerConnection;
  worker: WorkerConnection;
  device?: DeviceLease;
  workerName?: string;
}

const changed = () => new ConnectError("The device reservation changed. Reopen Preview.", Code.FailedPrecondition);

const disconnected = () =>
  new ConnectError("The preview’s worker disconnected. Reconnect it and retry.", Code.Unavailable);

async function origin(core: GatewayCore, threadId: string) {
  if (!AGENT_WORKER_ID.test(threadId)) throw new ConnectError("Invalid thread id", Code.InvalidArgument);
  const { runtime, userId } = core[coreState].options;

  if (!(await runDatabase(runtime, ownerModuleEnabled(userId, "threads"))))
    throw new ConnectError(moduleDisabledMessage("threads"), Code.FailedPrecondition);
  const thread = await coreRun(core, (store) => store.thread(threadId));

  if (thread.owner_user_id !== userId || thread.deleted_at) throw new ConnectError("Thread unavailable", Code.NotFound);

  if (thread.archived_at || thread.rewind_pending_id || !thread.worker_id)
    throw new ConnectError("Reopen this thread to use its preview", Code.FailedPrecondition);
  const source = core.link.connections.get(thread.worker_id);

  if (!source?.isOpen) throw disconnected();

  return { source, projectId: thread.project_id };
}

function assertLinks(core: GatewayCore, route: PreviewRoute) {
  for (const link of [route.source, route.worker]) {
    if (!link.isOpen || core.link.connections.get(link.workerId) !== link) throw disconnected();
  }

  if (!route.worker.hello.capabilities.includes("agent_preview_v1"))
    throw new ConnectError("Update this worker to use interactive previews", Code.Unimplemented);
}

export async function authorizePreviewRoute(core: GatewayCore, threadId: string, tool: AgentTool, route: PreviewRoute) {
  if (route.device) {
    const current = await getRemoteDevices(core).preview(threadId);

    if (
      !current ||
      current.worker !== route.worker ||
      current.leaseId !== route.device.leaseId ||
      current.deviceId !== route.device.deviceId ||
      current.platform !== route.device.platform
    )
      throw changed();
  } else {
    const { source } = await origin(core, threadId);

    if (route.source !== source) throw disconnected();
    await core.agentTools.authorizePreview(source.workerId, tool);

    if (tool === AgentTool.DEVICE && getRemoteDevices(core).isRouting(threadId)) throw changed();
  }

  assertLinks(core, route);
}

function catalog(hosts: DeviceHost[]) {
  const targets = [];
  let bytes = 0;

  for (const host of hosts) {
    for (const device of host.inventory?.devices ?? []) {
      if (!device.booted || device.busy) continue;
      const routed = grantAllows(host, device);

      if (!routed && !host.local) continue;

      const target = create(AgentPreviewTargetSchema, {
        // Non-mobile targets on the thread worker keep the local native Preview path.
        id: routed ? `${host.workerId}/${device.platform}/${device.id}` : `${device.platform}:${device.id}`,
        deviceWorkerId: routed ? host.workerId : "",
        deviceId: device.id,
        platform: device.platform,
        label: `${device.name || device.id} · ${host.name}`,
      });

      bytes += toBinary(AgentPreviewTargetSchema, target).byteLength + 8;

      if (targets.length === 64 || bytes > 30 * 1024) return targets;
      targets.push(target);
    }
  }

  return targets;
}

/** A catalog watch is passive. An explicit choice can acquire a running device without a model turn. */
export async function* resolvePreviewRoute(
  core: GatewayCore,
  request: ui.WatchAgentPreviewRequest,
  scope: RunAgentTool,
  signal: AbortSignal,
): AsyncGenerator<AgentPreviewEvent, PreviewRoute | undefined> {
  const { threadId, deviceWorkerId, deviceLeaseId } = request;
  const { source, projectId } = await origin(core, threadId);

  if (!request.remoteDevice) {
    const route = { source, worker: source };
    await authorizePreviewRoute(core, threadId, scope.tool, route);

    return route;
  }

  if (!source.hello.capabilities.includes(REMOTE_DEVICE_CAPABILITY))
    throw new ConnectError("Update this worker to preview shared devices.", Code.Unimplemented);

  const broker = getRemoteDevices(core);
  const deviceScope = await readScope(core, threadId, "", source);
  let previous = "";

  while (!signal.aborted) {
    let device = await broker.preview(threadId);

    if (!device && deviceLeaseId) throw changed();

    if (!device && deviceWorkerId)
      device = await broker.previewTarget(threadId, deviceWorkerId, scope.deviceId, scope.platform, signal);

    if (device) {
      if (
        (deviceLeaseId && device.leaseId !== deviceLeaseId) ||
        (deviceWorkerId && device.worker.workerId !== deviceWorkerId) ||
        (scope.deviceId && device.deviceId !== scope.deviceId) ||
        (scope.platform && device.platform !== scope.platform)
      )
        throw changed();
      const hosts = await listDeviceHosts(core, source.workerId, projectId);

      const workerName =
        hosts.find((host) => host.workerId === device.worker.workerId)?.name ||
        device.worker.hello.host?.hostname ||
        device.worker.workerId;

      const route = { source, worker: device.worker, device, workerName };
      assertLinks(core, route);

      return route;
    }

    if (deviceWorkerId || deviceLeaseId) throw changed();

    const inspected = await hostsFor(core, deviceScope, true);
    await checkScope(core, deviceScope);

    const current = await hostsFor(core, deviceScope);
    inspectHosts(current, inspected);
    const targets = catalog(current);
    const signature = JSON.stringify(targets);

    if (signature !== previous) {
      previous = signature;
      yield create(AgentPreviewEventSchema, {
        state: "ready",
        mode: "screenshots",
        targets,
        detail: targets.length
          ? "Choose a device to open Preview."
          : "No available devices. Check Agent tools for shared devices.",
      });
    }

    await delay(2_000, undefined, { signal }).catch((cause) => {
      if (!signal.aborted) throw cause;
    });
  }

  return undefined;
}

/** A lease only authorizes the pinned device. Never forward sibling targets from the host's native catalog. */
export function devicePreviewEvent(route: PreviewRoute, event: AgentPreviewEvent): AgentPreviewEvent {
  const lease = route.device;

  if (!lease) return event;

  if (event.state === "error" || event.state === "closed")
    return create(AgentPreviewEventSchema, {
      state: event.state,
      previewId: event.previewId,
      deviceWorkerId: route.worker.workerId,
      deviceLeaseId: lease.leaseId,
      detail: event.state === "error" ? "The shared device preview stopped. Check the device and retry." : "",
    });

  if (event.deviceLeaseId !== lease.leaseId) throw changed();
  const nativeId = `${lease.platform}:${lease.deviceId}`;

  const target = event.targets.find(
    (t) => t.id === nativeId && t.platform === lease.platform && t.deviceId === lease.deviceId,
  );

  if ((event.targetId && (event.targetId !== nativeId || !target)) || (event.state === "frame" && !event.targetId))
    throw changed();
  const deviceWorkerId = route.worker.workerId;
  const id = `${deviceWorkerId}/${lease.platform}/${lease.deviceId}`;
  const label = target ? `${target.label || lease.deviceId} · ${route.workerName}` : "";

  return create(AgentPreviewEventSchema, {
    ...event,
    deviceWorkerId,
    url: "",
    targetId: event.targetId ? id : "",
    title: label,
    targets: target
      ? [
          create(AgentPreviewTargetSchema, {
            id,
            label,
            platform: lease.platform,
            deviceId: lease.deviceId,
            active: Boolean(event.targetId),
            deviceWorkerId,
            deviceLeaseId: lease.leaseId,
          }),
        ]
      : [],
  });
}
