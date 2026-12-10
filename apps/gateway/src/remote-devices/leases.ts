import { detachDatabaseScope } from "../database-runner.ts";
import type { MessageInitShape } from "@bufbuild/protobuf";
import type { AgentToolSessionDefaults, RemoteDeviceCommandSchema, RemoteDeviceTarget } from "@canopy/contracts";
import { DEVICE_INVENTORY_PROBE_MS, validDeviceId } from "@canopy/domain/device-inventory";
import type { GatewayCore } from "../core/core.ts";
import { checkDeviceTarget, currentLink, type DeviceScope } from "./access.ts";
import { DeviceRefusal, DeviceUncertain } from "./errors.ts";
import { grantAllows, inspectHosts, type DeviceChoice, type DeviceHost } from "./catalog.ts";

type Command = MessageInitShape<typeof RemoteDeviceCommandSchema>;

export interface DeviceLease extends DeviceChoice {
  readonly scope: DeviceScope;
  readonly leaseId: string;
  readonly lifetime: AbortController;
  state: "acquiring" | "active" | "retiring";
  timer?: Timer;
  retirement?: Promise<boolean>;
  checking?: Promise<void>;
  checkedAt?: number;
}

const idleMs = 300_000;
const stale = () => new DeviceRefusal("The Device reservation has ended. Acquire a device again.");

function leaseCommand(lease: DeviceLease, fields: Command): Command {
  return { leaseId: lease.leaseId, threadId: lease.scope.threadId, projectId: lease.scope.projectId ?? "", ...fields };
}

function nativeTarget(lease: DeviceLease) {
  return { deviceId: lease.device.id, platform: lease.device.platform, deviceKind: lease.device.kind };
}

function sameTarget(expected: RemoteDeviceTarget, actual: RemoteDeviceTarget): boolean {
  if (
    expected.platform !== actual.platform ||
    expected.kind !== actual.kind ||
    !actual.booted ||
    !validDeviceId(actual.id) ||
    actual.name.length > 128
  )
    return false;

  if (expected.id === actual.id) return true;
  // A stopped Android AVD is named by its configuration until adb assigns its runtime serial.
  const avd = (name: string) => name.toLowerCase().replaceAll("_", " ").replaceAll(/\s+/g, " ").trim();

  return (
    !expected.booted &&
    expected.kind === "emulator" &&
    expected.platform === "android" &&
    /^emulator-\d+$/.test(actual.id) &&
    avd(expected.name) === avd(actual.name)
  );
}

/** The worker owns the physical reservation. This binds its authenticated link and generation to the source thread. */
export class DeviceLeases {
  readonly #byThread = new Map<string, DeviceLease>();
  constructor(readonly core: GatewayCore) {}

  get(threadId: string) {
    return this.#byThread.get(threadId);
  }

  invalidate(matches: (lease: DeviceLease) => boolean) {
    for (const lease of this.#byThread.values()) if (matches(lease)) this.retireInBackground(lease);
  }

  assertCurrent(lease: DeviceLease) {
    if (
      this.get(lease.scope.threadId) !== lease ||
      lease.state === "retiring" ||
      !currentLink(this.core, lease.scope.source) ||
      !currentLink(this.core, lease.host.worker)
    )
      throw stale();
  }

  checkHost(lease: DeviceLease, current: DeviceHost[]) {
    try {
      inspectHosts(current, [lease.host], lease);
    } catch (error) {
      this.retireInBackground(lease);
      throw error;
    }
  }

  async authorize(lease: DeviceLease, turnId?: string, publishing = false) {
    this.assertCurrent(lease);

    try {
      const mode = await checkDeviceTarget(this.core, lease.scope, lease, turnId, publishing);
      this.assertCurrent(lease);

      return mode;
    } catch (error) {
      // Ending a model turn alone leaves its thread's reservation available to Preview and later turns.
      if (!turnId) this.retireInBackground(lease);
      else if (!lease.lifetime.signal.aborted)
        await checkDeviceTarget(this.core, lease.scope, lease).catch(() => this.retireInBackground(lease));
      throw error;
    }
  }

  touch(lease: DeviceLease) {
    if (lease.state !== "active") return;
    clearTimeout(lease.timer);
    lease.timer = setTimeout(() => this.retireInBackground(lease), idleMs);
    lease.timer.unref();
  }

  async acquire(
    scope: DeviceScope,
    choice: DeviceChoice,
    callId: string,
    options: { boot: boolean; timeoutMs: number; defaults?: AgentToolSessionDefaults },
    signal: AbortSignal,
    authorize: () => Promise<void>,
  ): Promise<DeviceLease> {
    if (this.get(scope.threadId))
      throw new DeviceRefusal("This thread already has a Device reservation or cleanup in progress.");

    if (this.#byThread.size >= 256) throw new DeviceRefusal("The Device reservation limit has been reached.");

    const lease: DeviceLease = {
      ...choice,
      scope,
      leaseId: crypto.randomUUID(),
      lifetime: new AbortController(),
      state: "acquiring",
    };

    this.#byThread.set(scope.threadId, lease);
    this.core.agentPreviews.stopDevice(scope.threadId);

    try {
      await authorize();

      const reply = await this.#command(
        lease,
        {
          action: "acquire",
          callId,
          ...nativeTarget(lease),
          boot: options.boot,
          timeoutMs: options.timeoutMs,
          ...(options.defaults && { agentToolDefaults: options.defaults }),
        },
        signal,
        (options.timeoutMs || DEVICE_INVENTORY_PROBE_MS) + 5_000,
      );

      const actual = reply.device;

      if (!actual || !grantAllows(choice.host, actual) || !sameTarget(choice.device, actual))
        throw new DeviceRefusal("The Device host returned a different target from the one authorized.");
      // Keep only inspected display metadata and the confirmed native ID for this lease.
      lease.device = {
        ...choice.device,
        id: actual.id,
        booted: true,
        busy: true,
        ...(actual.canInstall !== undefined && { canInstall: actual.canInstall }),
      };
      lease.checkedAt = Date.now();
      await authorize();
      this.assertCurrent(lease);
      signal.throwIfAborted();
      lease.state = "active";
      this.touch(lease);

      return lease;
    } catch (error) {
      this.retireInBackground(lease);
      throw error;
    }
  }

  async #command(lease: DeviceLease, fields: Command & { callId: string }, signal: AbortSignal, timeoutMs: number) {
    this.assertCurrent(lease);
    const live = AbortSignal.any([signal, lease.lifetime.signal]);
    live.throwIfAborted();
    const worker = lease.host.worker;
    let cancelled = false;

    const cancel = () => {
      if (cancelled || !currentLink(this.core, worker) || fields.action === "status") return;
      cancelled = true;
      void worker
        .sendCommand({ case: "remoteDevice", value: leaseCommand(lease, { action: "cancel", callId: fields.callId }) })
        // Cancellation is best effort after the invocation ends on this link.
        .catch(() => {});
    };

    live.addEventListener("abort", cancel, { once: true });

    try {
      const response = await worker
        .sendCommand(
          { case: "remoteDevice", value: leaseCommand(lease, fields) },
          timeoutMs,
          undefined,
          undefined,
          undefined,
          live,
        )
        .catch(() => {
          cancel();

          if (fields.action === "status") throw stale();
          throw new DeviceUncertain();
        });

      if (!response.ok || !response.remoteDevice) {
        if (response.errorCode === "REMOTE_DEVICE_LEASE_LOST") {
          this.retireInBackground(lease);

          if (fields.action === "call") throw new DeviceUncertain();
          throw stale();
        }

        if (response.errorCode === "REMOTE_DEVICE_OUTCOME_UNKNOWN" || !response.errorCode) throw new DeviceUncertain();
        throw new DeviceRefusal("The Device host could not complete the operation on the selected target.");
      }

      // Authorization can end while a successful effect's reply is travelling back.
      if (live.aborted || !currentLink(this.core, lease.scope.source) || !currentLink(this.core, worker)) {
        if (fields.action !== "status") throw new DeviceUncertain();
        throw stale();
      }

      this.assertCurrent(lease);

      return response.remoteDevice;
    } finally {
      live.removeEventListener("abort", cancel);
    }
  }

  async call(
    lease: DeviceLease,
    callId: string,
    name: string,
    argumentsJson: string,
    signal: AbortSignal,
    timeoutMs: number,
  ) {
    if (lease.state !== "active") throw stale();
    this.touch(lease);

    const reply = await this.#command(
      lease,
      { action: "call", ...nativeTarget(lease), callId, name, argumentsJson, timeoutMs },
      signal,
      timeoutMs,
    );

    this.touch(lease);

    if (Buffer.byteLength(reply.resultJson) > 6 * 1024 * 1024) throw new DeviceUncertain();

    return reply.resultJson;
  }

  status(lease: DeviceLease, maxAgeMs = 0): Promise<void> | undefined {
    this.assertCurrent(lease);

    if (lease.state !== "active") throw stale();

    if (lease.checking) return lease.checking;

    if (maxAgeMs && lease.checkedAt && Date.now() - lease.checkedAt < maxAgeMs) return;

    const check = this.#command(
      lease,
      { action: "status", ...nativeTarget(lease), callId: crypto.randomUUID() },
      lease.lifetime.signal,
      5_000,
    )
      .then((reply) => {
        if (!reply.device || !sameTarget(lease.device, reply.device)) throw stale();

        if (reply.device.canInstall !== undefined) lease.device.canInstall = reply.device.canInstall;
        lease.checkedAt = Date.now();
        this.touch(lease);
      })
      .catch((error) => {
        this.retireInBackground(lease);
        throw error;
      })
      .finally(() => {
        delete lease.checking;
      });

    lease.checking = check;

    return check;
  }

  /** Cancel and release the old UUID only. Keep the thread fenced while a live worker has not acknowledged cleanup. */
  retireInBackground(lease: DeviceLease): void {
    void detachDatabaseScope(() => this.retire(lease));
  }

  retire(lease: DeviceLease): Promise<boolean> {
    if (this.get(lease.scope.threadId) !== lease) return Promise.resolve(true);

    if (lease.retirement) return lease.retirement;
    clearTimeout(lease.timer);
    lease.state = "retiring";
    lease.lifetime.abort();
    this.core.agentPreviews.stopDevice(lease.scope.threadId);
    const worker = lease.host.worker;

    const cleanup = async () => {
      let acknowledged = false;

      if (currentLink(this.core, worker)) {
        const result = await worker
          .sendCommand(
            { case: "remoteDevice", value: leaseCommand(lease, { action: "release", callId: crypto.randomUUID() }) },
            20_000,
          )
          // A missing release ACK schedules another retirement attempt on the current link.
          .catch(() => undefined);

        acknowledged = Boolean(result?.ok || result?.errorCode === "REMOTE_DEVICE_LEASE_LOST");

        if (currentLink(this.core, worker) && !acknowledged) {
          lease.timer = setTimeout(() => this.retireInBackground(lease), 10_000);
          lease.timer.unref();

          return false;
        }
      }

      if (this.get(lease.scope.threadId) === lease) this.#byThread.delete(lease.scope.threadId);

      return acknowledged;
    };

    lease.retirement = cleanup().finally(() => {
      delete lease.retirement;
    });

    return lease.retirement;
  }
}
