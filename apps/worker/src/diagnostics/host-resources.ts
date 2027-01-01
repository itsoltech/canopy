import { cpus, freemem, totalmem } from "node:os";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

function cpuTimes() {
  try {
    const processors = cpus();
    let idle = 0;
    let total = 0;

    for (const { times } of processors) {
      idle += times.idle;
      total += times.user + times.nice + times.sys + times.idle + times.irq;
    }

    return { idle, total, count: processors.length };
  } catch {
    return undefined;
  }
}

function capacity(available: number, total: number) {
  if (
    !Number.isSafeInteger(available) ||
    !Number.isSafeInteger(total) ||
    available < 0 ||
    total <= 0 ||
    available > total
  )
    return;

  return create(ui.HostCapacitySchema, { availableBytes: BigInt(available), totalBytes: BigInt(total) });
}

function memory() {
  try {
    return capacity(freemem(), totalmem());
  } catch {
    return undefined;
  }
}

/** CPU is averaged across one report interval. Reuse the data volume read from the slower disk sampler. */
export class HostResources {
  #previous: ReturnType<typeof cpuTimes>;
  #disk: { at: number; capacity: ui.HostCapacity } | undefined;

  reset() {
    this.#previous = cpuTimes();
  }

  clearDisk() {
    this.#disk = undefined;
  }

  disk(available: number, total: number) {
    const value = capacity(available, total);
    this.#disk = value && { at: Date.now(), capacity: value };
  }

  snapshot() {
    const previous = this.#previous;
    const current = cpuTimes();
    this.#previous = current;
    const age = this.#disk && Date.now() - this.#disk.at;
    const disk = age !== undefined && age >= 0 && age <= 65_000 ? this.#disk?.capacity : undefined;
    const sample = create(ui.WorkerHostResourcesSchema, { memory: memory(), disk });

    if (previous && current && previous.count === current.count) {
      const elapsed = current.total - previous.total;
      const idle = current.idle - previous.idle;

      if (elapsed > 0 && idle >= 0 && idle <= elapsed) sample.cpuPercent = (100 * (elapsed - idle)) / elapsed;
    }

    return sample;
  }
}
