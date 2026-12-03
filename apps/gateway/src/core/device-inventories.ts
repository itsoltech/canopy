import { timestampMs } from "@bufbuild/protobuf/wkt";
import { type AgentToolInfo, type DeviceInventory } from "@canopy/contracts";
import { REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import {
  DEVICE_DISCOVERY_FAILED,
  DEVICE_INVENTORY_PROBE_MS,
  safeDeviceInventory,
} from "@canopy/domain/device-inventory";
import type { WorkerConnection } from "../worker-link/index.ts";

const maxAgeMs = 30_000;
const failedAgeMs = 5_000;

interface LiveDeviceReport {
  inventory?: DeviceInventory;
  until: number;
  pending?: Promise<void>;
}

export function withoutDeviceInventory(tool: AgentToolInfo) {
  const { deviceInventory: _inventory, ...status } = tool;

  return status;
}

/** Inventory and proof of the pinned Device binary belong to the exact authenticated stream. */
export class DeviceInventories {
  readonly #reports = new WeakMap<WorkerConnection, LiveDeviceReport>();

  report(connection: WorkerConnection, pinned: boolean, inventory?: DeviceInventory): void {
    if (!pinned || !connection.hello.capabilities.includes(REMOTE_DEVICE_CAPABILITY)) {
      this.#reports.delete(connection);

      return;
    }

    const state = this.#reports.get(connection) ?? { until: 0 };
    this.#reports.set(connection, state);

    // A status-only update can precede cold discovery. A previous observation on this link keeps its own expiry.
    if (inventory) this.#remember(state, inventory);
  }

  pinned(connection: WorkerConnection): boolean {
    return connection.isOpen && this.#reports.has(connection);
  }

  cached(connection: WorkerConnection): DeviceInventory | undefined {
    const state = this.#reports.get(connection);

    return connection.isOpen && state && Date.now() < state.until ? state.inventory : undefined;
  }

  #remember(state: LiveDeviceReport, value: DeviceInventory): void {
    if (!value.checkedAt || value.checkedAt.nanos < 0 || value.checkedAt.nanos >= 1_000_000_000) return;
    const now = Date.now();
    const observed = timestampMs(value.checkedAt);

    if (!Number.isSafeInteger(observed) || observed > now + maxAgeMs || observed <= now - maxAgeMs) return;

    if (state.inventory?.checkedAt && timestampMs(state.inventory.checkedAt) > observed) return;
    state.inventory = safeDeviceInventory(value);
    state.until =
      Math.min(now, observed) + (state.inventory.detail === DEVICE_DISCOVERY_FAILED ? failedAgeMs : maxAgeMs);
  }

  async refresh(connection: WorkerConnection): Promise<void> {
    const state = this.#reports.get(connection);

    if (!connection.isOpen || !state || Date.now() < state.until) return;
    state.pending ??= connection
      .sendCommand({ case: "remoteDevice", value: { action: "inventory" } }, DEVICE_INVENTORY_PROBE_MS + 10_000)
      .then((result) => {
        if (result.ok && result.remoteDevice?.inventory) this.#remember(state, result.remoteDevice.inventory);
      })
      // The probe expires the previous inventory below and allows a fresh query.
      .catch(() => {})
      .finally(() => {
        delete state.pending;

        if (state.until <= Date.now()) {
          delete state.inventory;
          state.until = Date.now() + 2_000;
        }
      });
    await state.pending;
  }
}
