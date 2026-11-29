import type { RemoteDeviceCommand } from "@canopy/contracts";
import { DEVICE_INVENTORY_PROBE_MS, validDeviceId } from "@canopy/domain/device-inventory";
import type { Device } from "../agent-tools/device-pool.ts";
import { abortable, requestDeadline } from "../agent-tools-mcp/protocol.ts";
import type { AutomationStdio } from "../agent-tools-mcp/stdio.ts";
import { detachDeviceArtifacts, recoverDeviceArtifacts } from "../device-artifacts/index.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { CommandError, type CommandOutput } from "../runtime/host-types.ts";
import { deviceResult, deviceUncertain, INSTALL_TIMEOUT_MS, nativeDevice, runNativeDevice } from "./native.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxCallsPerLease = 8192;
const maxRetiredLeases = 4096;
const replayWindowMs = 15 * 60_000;
const leaseLost = () => new CommandError("REMOTE_DEVICE_LEASE_LOST", "The device reservation has ended.", false);

type Scope = Pick<RemoteDeviceCommand, "leaseId" | "projectId" | "threadId">;

type Reply = NonNullable<CommandOutput["remoteDevice"]>;

interface Lease extends Scope {
  readonly link: GatewayLink;
  readonly controller: AbortController;
  readonly native: AutomationStdio;
  readonly calls: Set<string>;
  readonly requestedId: string;
  readonly platform: string;
  readonly kind: string;
  device?: Device;
  poolSignal?: AbortSignal;
  activeCall?: string;
  acquiring?: Promise<void>;
  retiring?: Promise<void>;
}

/** All routing authority is in memory, bound to an individual authenticated link and native pool reservation. */
export class RemoteDeviceExecutor {
  readonly #leases = new Map<string, Lease>();
  readonly #threads = new Map<string, Lease>();
  readonly #localPreviews = new Map<string, { controller: AbortController; viewers: number }>();
  readonly #artifactCleanup = new Set<Promise<void>>();
  // Remember closed IDs through the longest in-flight acquisition/transfer, including across a link replacement.
  readonly #retired = new Map<string, number>();
  #refuseAcquiresUntil = 0;
  #closed = false;
  #connection: { link: GatewayLink; controller: AbortController } | undefined;

  constructor(readonly ctx: HostContext) {}

  attach(link: GatewayLink): void {
    if (this.#closed || this.#connection?.link === link) return;

    if (this.#connection) this.detach(this.#connection.link);

    try {
      recoverDeviceArtifacts(this.ctx);
    } catch {
      this.ctx.ops.log("Device file cleanup will retry before the next file transfer");
    }

    this.#connection = { link, controller: new AbortController() };
    void link.closed.then(() => this.detach(link));
  }

  detach(link: GatewayLink): void {
    const connection = this.#connection;

    if (connection?.link !== link) return;
    this.#connection = undefined;
    connection.controller.abort();

    for (const local of this.#localPreviews.values()) local.controller.abort();
    this.#localPreviews.clear();

    for (const lease of this.#leases.values()) if (lease.link === link) void this.#retire(lease).catch(() => {});
    const cleanup = detachDeviceArtifacts(this.ctx, link).catch(() => this.ctx.ops.log("Device file cleanup failed"));
    this.#artifactCleanup.add(cleanup);
    void cleanup.then(() => this.#artifactCleanup.delete(cleanup));
  }

  async close(): Promise<void> {
    this.#closed = true;

    if (this.#connection) this.detach(this.#connection.link);
    await Promise.allSettled([
      ...this.#artifactCleanup,
      ...[...this.#leases.values()].map((lease) => this.#retire(lease)),
    ]);
  }

  closeThread(threadId: string): Promise<void> {
    this.#fenceLocal(threadId);
    const lease = this.#threads.get(threadId);

    return lease ? this.#retire(lease) : Promise.resolve();
  }

  previewLease(link: GatewayLink, threadId: string, leaseId: string, deviceId: string, platform: string) {
    if (!this.connected(link) || !this.#threadOpen(threadId)) return;
    const lease = this.#threads.get(threadId);

    if (!leaseId) {
      if (lease) return;
      const local = this.#localPreviews.get(threadId) ?? { controller: new AbortController(), viewers: 0 };
      local.viewers++;
      this.#localPreviews.set(threadId, local);

      return local.controller.signal;
    }

    if (lease?.leaseId !== leaseId || !this.#current(lease) || !this.#target(lease, deviceId, platform)) return;

    return lease.controller.signal;
  }

  artifactLease(link: GatewayLink, scope: Scope): AbortSignal | undefined {
    const lease = this.#binding(link, scope);

    return lease && this.#current(lease) ? lease.controller.signal : undefined;
  }

  releaseLocalPreview(threadId: string, signal: AbortSignal): void {
    const local = this.#localPreviews.get(threadId);

    if (local?.controller.signal === signal && --local.viewers === 0) this.#localPreviews.delete(threadId);
  }

  async execute(command: RemoteDeviceCommand, link?: GatewayLink): Promise<Reply> {
    const connection = this.#connection;

    if (!link || !connection || !this.connected(link))
      throw new CommandError("REMOTE_DEVICE_DISCONNECTED", "The device host connection changed.", false);

    if (command.action === "inventory") {
      const deadline = requestDeadline([connection.controller.signal], DEVICE_INVENTORY_PROBE_MS + 5_000);

      try {
        const inventory = await abortable(this.ctx.state.agentTools.deviceInventory(deadline.signal), deadline.signal);
        deadline.signal.throwIfAborted();

        return { inventory };
      } finally {
        deadline.dispose();
      }
    }

    if (
      !uuid.test(command.threadId) ||
      !uuid.test(command.leaseId) ||
      (command.projectId && !uuid.test(command.projectId))
    )
      throw new Error("Invalid device reservation scope.");

    if (["acquire", "call", "cancel"].includes(command.action) && !uuid.test(command.callId))
      throw new Error("Invalid device operation ID.");

    if (command.action === "acquire") return this.#acquire(command, link);
    const lease = this.#binding(link, command);

    if (lease && command.deviceKind && command.deviceKind !== lease.kind) throw leaseLost();

    if (command.action === "release" || command.action === "cancel") {
      if (!lease) {
        if (this.#leases.has(command.leaseId)) throw leaseLost();
        this.#rememberClosed(command.leaseId);

        return {};
      }

      if (
        (command.deviceId && ![lease.requestedId, lease.device?.id].includes(command.deviceId)) ||
        (command.platform && command.platform !== lease.platform)
      )
        throw leaseLost();

      if (command.action === "cancel") {
        this.#consume(lease, command.callId);

        if (lease.activeCall === command.callId) void this.#retire(lease).catch(() => {});

        return {};
      }

      await this.#retire(lease);

      return { resultJson: deviceResult({ released: true }) };
    }

    if (!lease || !this.#current(lease) || !this.#target(lease, command.deviceId, command.platform)) throw leaseLost();

    if (command.action === "status") {
      await this.ctx.state.agentTools.touchRemoteDevice(command.threadId, lease.device.id);

      if (!this.#current(lease)) throw leaseLost();

      return { device: { ...lease.device, busy: true } };
    }

    if (command.action === "call") return this.#call(lease, command, lease.device);
    throw new Error("Unknown device host action.");
  }

  #binding(link: GatewayLink, scope: Scope): Lease | undefined {
    const lease = this.#leases.get(scope.leaseId);

    return this.connected(link) &&
      lease?.link === link &&
      lease.threadId === scope.threadId &&
      lease.projectId === scope.projectId
      ? lease
      : undefined;
  }

  connected(link: GatewayLink): boolean {
    const state = this.ctx.state;

    return this.#connection?.link === link && state.link === link && !state.closing && !state.shuttingDown;
  }

  #threadOpen(threadId: string): boolean {
    return !this.ctx.state.closedThreads.has(threadId) && !this.ctx.state.unloadingThreads.has(threadId);
  }

  #current(lease: Lease): lease is Lease & { device: Device } {
    const tools = this.ctx.state.agentTools;
    const device = tools.currentDevice(lease.threadId);

    return Boolean(
      lease.device &&
      device &&
      !lease.controller.signal.aborted &&
      this.connected(lease.link) &&
      this.#threadOpen(lease.threadId) &&
      lease.poolSignal &&
      lease.poolSignal === tools.deviceLeaseSignal(lease.threadId) &&
      !lease.poolSignal.aborted &&
      lease.device.id === device.id &&
      lease.platform === device.platform &&
      lease.kind === device.kind,
    );
  }

  #target(lease: Lease, deviceId: string, platform: string): boolean {
    return lease.device?.id === deviceId && lease.platform === platform;
  }

  #fenceLocal(threadId: string): void {
    this.#localPreviews.get(threadId)?.controller.abort();
    this.#localPreviews.delete(threadId);
  }

  #rememberClosed(id: string): void {
    const now = Date.now();

    for (const [key, expiry] of this.#retired) {
      if (expiry > now) break;
      this.#retired.delete(key);
    }

    this.#retired.delete(id);
    const expiry = now + replayWindowMs;

    if (this.#retired.size >= maxRetiredLeases) this.#refuseAcquiresUntil = expiry;
    else this.#retired.set(id, expiry);
  }

  async #acquire(command: RemoteDeviceCommand, link: GatewayLink): Promise<Reply> {
    const { leaseId, threadId, projectId, deviceId, platform, deviceKind } = command;

    const supported =
      (platform === "ios" && ["device", "simulator"].includes(deviceKind)) ||
      (platform === "android" && ["device", "emulator"].includes(deviceKind));

    if (!this.#threadOpen(threadId) || !validDeviceId(deviceId) || !supported || command.timeoutMs > 240_000)
      throw new Error("Invalid device acquisition target.");

    if (this.#leases.has(leaseId) || (this.#retired.get(leaseId) ?? 0) > Date.now()) throw leaseLost();

    if (this.#leases.size >= 256 || this.#refuseAcquiresUntil > Date.now())
      throw new CommandError("REMOTE_DEVICE_BUSY", "The device host has reached its reservation limit.", false);

    if (this.#threads.has(threadId))
      throw new CommandError(
        "REMOTE_DEVICE_BUSY",
        "This thread already has a device reservation or cleanup in progress.",
        false,
      );

    const lease: Lease = {
      leaseId,
      threadId,
      projectId,
      link,
      controller: new AbortController(),
      native: nativeDevice(this.ctx, command),
      calls: new Set(),
      requestedId: deviceId,
      platform,
      kind: deviceKind,
      activeCall: command.callId,
    };

    this.#leases.set(leaseId, lease);
    this.#threads.set(threadId, lease);
    this.#fenceLocal(threadId);
    const tools = this.ctx.state.agentTools;
    lease.acquiring = Promise.resolve()
      .then(() =>
        tools.acquireRemoteDevice(
          threadId,
          { id: deviceId, platform, kind: deviceKind },
          command.boot,
          command.timeoutMs,
          lease.controller.signal,
        ),
      )
      .then((device) => {
        lease.device = device;
        const pool = tools.deviceLeaseSignal(threadId);

        if (!pool || pool.aborted) throw leaseLost();
        lease.poolSignal = pool;
        pool.addEventListener(
          "abort",
          () => {
            void this.#retire(lease).catch(() => {});
          },
          { once: true },
        );
      });

    try {
      await lease.acquiring;

      if (!this.#current(lease)) throw leaseLost();
      const device = { ...lease.device, busy: true };

      return { device, resultJson: deviceResult({ device, reserved: true }) };
    } catch (error) {
      await this.#retire(lease);
      throw error;
    } finally {
      delete lease.activeCall;
    }
  }

  async #call(lease: Lease, command: RemoteDeviceCommand, device: Device): Promise<Reply> {
    if (lease.activeCall || lease.calls.has(command.callId))
      throw new CommandError(
        "REMOTE_DEVICE_BUSY",
        "A device operation is pending or this call ID was already used.",
        false,
      );
    this.#consume(lease, command.callId);
    lease.activeCall = command.callId;
    const limit = ["install", "reinstall"].includes(command.name) ? INSTALL_TIMEOUT_MS : 90_000;
    const deadline = requestDeadline([lease.controller.signal], Math.min(command.timeoutMs || limit, limit));

    try {
      const resultJson = await runNativeDevice(this.ctx, lease.link, command, device, lease.native, deadline.signal);

      if (!this.#current(lease) || deadline.signal.aborted) throw deviceUncertain();

      return { resultJson };
    } catch (error) {
      if (
        deadline.signal.aborted ||
        (error instanceof CommandError && error.code === "REMOTE_DEVICE_OUTCOME_UNKNOWN")
      ) {
        void this.#retire(lease).catch(() => {});
        throw deviceUncertain();
      }

      throw error;
    } finally {
      deadline.dispose();
      delete lease.activeCall;
    }
  }

  #consume(lease: Lease, id: string): void {
    if (!lease.calls.has(id) && lease.calls.size >= maxCallsPerLease) {
      void this.#retire(lease).catch(() => {});
      throw leaseLost();
    }

    lease.calls.add(id);
  }

  #retire(lease: Lease): Promise<void> {
    if (lease.retiring) return lease.retiring;
    const done = Promise.withResolvers<void>();
    lease.retiring = done.promise;
    lease.controller.abort();
    this.#rememberClosed(lease.leaseId);
    const stopped = lease.native.close();

    const release = async () => {
      // Cancelling an RPC can finish its JS promise before the upstream process exits. Drain that process
      // before closing its daemon session and making the physical target available to another lease.
      await Promise.allSettled([stopped, lease.acquiring]);

      // Pool expiry can precede this cleanup. Only the native generation we acquired may be released.
      if (lease.poolSignal && lease.poolSignal === this.ctx.state.agentTools.deviceLeaseSignal(lease.threadId))
        await this.ctx.state.agentTools.releaseRemoteDevice(lease.threadId);
    };

    void Promise.allSettled([stopped, release()]).then((results) => {
      this.#leases.delete(lease.leaseId);
      this.#threads.delete(lease.threadId);
      const failed = results.find((item) => item.status === "rejected");

      if (failed) done.reject(new Error("Native device cleanup is pending."));
      else done.resolve();
    });

    return done.promise;
  }
}
