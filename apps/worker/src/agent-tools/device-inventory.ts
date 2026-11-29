import { timestampNow } from "@bufbuild/protobuf/wkt";
import type { DeviceInventory } from "@canopy/contracts";
import {
  DEVICE_DISCOVERY_FAILED,
  DEVICE_INVENTORY_PROBE_MS,
  safeDeviceInventory,
} from "@canopy/domain/device-inventory";
import { abortable, type Device } from "./device-pool-state.ts";

interface Probe {
  task: Promise<DeviceInventory>;
  controller: AbortController;
  revision: number;
  readers: number;
}

/** Sharing a probe avoids parallel CLI lists; the final cancelling reader also stops the subprocess. */
export class WorkerDeviceInventory {
  #revision = 0;
  #closed = false;
  #cache: { value: DeviceInventory; expires: number } | undefined;
  #probe: Probe | undefined;

  constructor(
    readonly discover: (signal: AbortSignal) => Promise<Device[]>,
    readonly reserved: (id: string) => boolean,
    private readonly deadline: (ms: number) => AbortSignal = (ms) => AbortSignal.timeout(ms),
  ) {}

  /** A manual refresh can join an in-flight native list. */
  clearCache(): void {
    this.#cache = undefined;
  }

  invalidate(): void {
    this.#revision++;
    this.clearCache();
  }

  close(): void {
    this.#closed = true;
    this.invalidate();
    this.#probe?.controller.abort();
  }

  async read(signal: AbortSignal): Promise<DeviceInventory> {
    for (;;) {
      signal.throwIfAborted();

      if (this.#closed) throw new Error("Device inventory is closed");

      if (this.#cache && this.#cache.expires > Date.now()) return this.#cache.value;
      const probe = (this.#probe ??= this.#start());
      probe.readers++;

      try {
        const value = await abortable(probe.task, signal);
        signal.throwIfAborted();

        if (probe.revision === this.#revision) return value;
      } finally {
        probe.readers--;

        if (!probe.readers && this.#probe === probe) {
          this.#probe = undefined;
          probe.controller.abort();
        }
      }
    }
  }

  #start(): Probe {
    const controller = new AbortController();
    const revision = this.#revision;
    const signal = AbortSignal.any([controller.signal, this.deadline(DEVICE_INVENTORY_PROBE_MS)]);

    const task = this.#discover(signal)
      .then((value) => {
        if (this.#revision === revision && !controller.signal.aborted)
          this.#cache = { value, expires: Date.now() + 5_000 };

        return value;
      })
      .finally(() => {
        if (this.#probe?.controller === controller) this.#probe = undefined;
      });

    return { task, controller, readers: 0, revision };
  }

  async #discover(signal: AbortSignal): Promise<DeviceInventory> {
    try {
      const devices = (await this.discover(signal)).map((device) => ({
        ...device,
        busy: Boolean(device.busy || this.reserved(device.id)),
      }));

      return safeDeviceInventory({ devices, checkedAt: timestampNow() });
    } catch {
      return safeDeviceInventory({ detail: DEVICE_DISCOVERY_FAILED, checkedAt: timestampNow() });
    }
  }
}
