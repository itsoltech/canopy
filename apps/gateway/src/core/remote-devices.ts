import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, type AgentToolCall } from "@canopy/contracts";
import { validDeviceId } from "@canopy/domain/device-inventory";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  DeviceRefusal,
  checkDeviceTarget,
  currentLink,
  readScope,
  type DeviceScope,
} from "../remote-devices/access.ts";
import { catalog, hostsFor } from "../remote-devices/catalog.ts";
import { DeviceLeases, type DeviceLease } from "../remote-devices/leases.ts";
import { DeviceUncertain } from "../remote-devices/errors.ts";
import { DeviceRequests } from "../remote-devices/requests.ts";
import { DeviceRoute } from "../remote-devices/route.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { GatewayCore } from "./core.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";

const brokers = new WeakMap<GatewayCore, RemoteDevices>();

function previewBinding(lease: DeviceLease) {
  return {
    worker: lease.host.worker,
    leaseId: lease.leaseId,
    deviceId: lease.device.id,
    platform: lease.device.platform,
  };
}

class RemoteDevices {
  readonly #leases: DeviceLeases;
  readonly #requests = new DeviceRequests();
  readonly #observed = new WeakSet<WorkerConnection>();

  constructor(readonly core: GatewayCore) {
    this.#leases = new DeviceLeases(core);
  }

  #watch(worker: WorkerConnection) {
    if (this.#observed.has(worker)) return;
    this.#observed.add(worker);
    void worker.closed.then(() => {
      this.#requests.invalidate((call) => call.source === worker || call.inspecting.includes(worker));
      this.#leases.invalidate((lease) => lease.scope.source === worker || lease.host.worker === worker);
    });
  }

  invalidateWorker(workerId: string): void {
    // This grant covers lending the host's devices. Its own threads can independently borrow from another host.
    this.#requests.invalidate((call) => call.inspecting.some((worker) => worker.workerId === workerId));
    this.#leases.invalidate((lease) => lease.host.workerId === workerId);
  }

  invalidateThread(threadId: string): void {
    this.#requests.invalidate((call) => call.call.threadId === threadId);
    this.#leases.invalidate((lease) => lease.scope.threadId === threadId);
  }

  isRouting(threadId: string): boolean {
    return Boolean(this.#leases.get(threadId));
  }

  async route(call: AgentToolCall, source: WorkerConnection): Promise<void> {
    try {
      if (!currentLink(this.core, source)) throw new DeviceRefusal("The Device connection changed.");
      const invocation = this.#requests.begin(call, source);
      const reservation = this.#leases.get(call.threadId);
      this.#watch(source);
      const timeout = setTimeout(() => invocation.controller.abort(), Math.max(0, invocation.expires - Date.now()));
      timeout.unref();

      try {
        await this.#requests.enqueue(call.threadId, invocation.controller.signal, async () => {
          const scope = await readScope(this.core, call.threadId, call.turnId, source);
          invocation.controller.signal.throwIfAborted();

          if (reservation && this.#leases.get(call.threadId) !== reservation)
            throw new DeviceRefusal("The Device reservation changed while this action was waiting.");

          try {
            await new DeviceRoute(this.core, this.#leases, scope, invocation, (worker) => this.#watch(worker)).run();
          } catch (error) {
            if (error instanceof DeviceUncertain)
              this.#requests.invalidate((other) => other !== invocation && other.call.threadId === call.threadId);
            throw error;
          }
        });
      } finally {
        clearTimeout(timeout);
        this.#requests.finish(invocation);
      }
    } catch (error) {
      const refusal = create(AgentToolResultSchema, {
        callId: call.callId,
        isError: true,
        content:
          error instanceof DeviceRefusal
            ? error.message
            : "The Device operation was interrupted or lost access. Check the device before issuing it again.",
      });

      if (source.isOpen) source.send({ case: "agentToolResult", value: refusal });
    }
  }

  // A thread subscription must not wait for a worker status RPC. The image watch
  // separately confirms the device on the worker before starting capture.
  async allowsPreviewActivity(threadId: string, leaseId: string, workerId: string) {
    const lease = this.#leases.get(threadId);

    if (lease?.state !== "active" || lease.leaseId !== leaseId || lease.host.workerId !== workerId) return false;
    await this.#leases.authorize(lease);

    return true;
  }

  async preview(threadId: string) {
    const lease = this.#leases.get(threadId);

    if (lease?.state !== "active") return;

    try {
      await this.#leases.authorize(lease);
      const confirmation = this.#leases.status(lease, 1_000);

      if (confirmation) {
        await confirmation;
        await this.#leases.authorize(lease);
      }

      this.#leases.assertCurrent(lease);

      return previewBinding(lease);
    } catch {
      this.#leases.retireInBackground(lease);

      return undefined;
    }
  }

  async previewTarget(threadId: string, workerId: string, deviceId: string, platform: string, signal: AbortSignal) {
    if (
      !AGENT_WORKER_ID.test(threadId) ||
      !AGENT_WORKER_ID.test(workerId) ||
      !validDeviceId(deviceId) ||
      !["ios", "android"].includes(platform)
    )
      throw new ConnectError("Choose a mobile device from this thread's catalog.", Code.InvalidArgument);
    const scope = await readScope(this.core, threadId);
    this.#watch(scope.source);

    return this.#requests.enqueue(threadId, signal, () =>
      this.#selectPreview(scope, workerId, deviceId, platform, signal),
    );
  }

  async #selectPreview(scope: DeviceScope, workerId: string, deviceId: string, platform: string, signal: AbortSignal) {
    const existing = this.#leases.get(scope.threadId);

    if (existing) {
      if (
        existing.host.workerId !== workerId ||
        existing.device.id !== deviceId ||
        existing.device.platform !== platform ||
        existing.scope.source !== scope.source
      )
        throw new ConnectError("This thread already has a different device reserved.", Code.FailedPrecondition);
      const bound = await this.preview(scope.threadId);

      if (bound?.leaseId !== existing.leaseId)
        throw new ConnectError("The Device reservation changed.", Code.FailedPrecondition);

      return bound;
    }

    const hosts = await hostsFor(this.core, scope, true);

    const choice = catalog(hosts).find(
      ({ host, device }) => host.workerId === workerId && device.id === deviceId && device.platform === platform,
    );

    if (!choice?.device.booted || choice.device.busy)
      throw new ConnectError(
        "Choose an available, running device from this thread's catalog.",
        Code.FailedPrecondition,
      );
    this.#watch(choice.host.worker);

    const authorize = async () => {
      await checkDeviceTarget(this.core, scope, choice);
      signal.throwIfAborted();
    };

    const lease = await this.#leases.acquire(
      scope,
      choice,
      crypto.randomUUID(),
      { boot: false, timeoutMs: 0 },
      signal,
      authorize,
    );

    return previewBinding(lease);
  }
}

/** Each gateway owns its leases and duplicate-call fences, including when multiple gateways share one process. */
export function getRemoteDevices(core: GatewayCore) {
  const known = brokers.get(core);

  if (known) return known;
  const broker = new RemoteDevices(core);
  brokers.set(core, broker);

  return broker;
}
