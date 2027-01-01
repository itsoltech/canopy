import { ui } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { getMessage, queries, SharedRead } from "#lib/shared/queries.svelte.ts";

const fetchResources = getMessage(ui.DiagnosticsSnapshotSchema, "/api/diagnostics?resources=workers");

/** The first computer is the gateway. Other computers send the worker's local ID inside their diagnostics. */
export const resources = new SharedRead(
  queries,
  "GetDiagnostics:worker-resources",
  async (signal) => {
    const started = Date.now();
    const snapshot = await fetchResources(signal);
    const samples = new Map<string, { host: ui.WorkerHostResources; expires: number }>();

    for (const [index, computer] of snapshot.computers.entries()) {
      if (computer.status !== "online" || computer.ageUncertain) continue;

      for (const link of computer.links) {
        const host = link.hostResources;

        if (link.kind !== "worker" || !link.online || !host) continue;
        const id = index ? qualifyId(link.targetId, computer.computerId) : link.targetId;

        if (index && id === link.targetId) continue;
        samples.set(id, { host, expires: started + 90_000 - host.sampleAgeMs });
      }
    }

    return samples;
  },
  10_000,
);

const amount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat(undefined, { style: "percent" });

function size(bytes: bigint, binary: boolean) {
  const scale = binary ? 1024 : 1000;
  const units = binary ? ["B", "KiB", "MiB", "GiB", "TiB"] : ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = Number(bytes);
  let unit = 0;

  while (value >= scale && unit < units.length - 1) {
    value /= scale;
    unit++;
  }

  return `${amount.format(value)} ${units[unit]}`;
}

export function resourceMetrics(host: ui.WorkerHostResources | undefined) {
  const memory = host?.memory;
  const disk = host?.disk;
  const used = memory ? memory.totalBytes - memory.availableBytes : 0n;
  const free = disk ? Number(disk.availableBytes) / Number(disk.totalBytes) : 0;

  return [
    { label: "CPU", value: host?.cpuPercent !== undefined ? percent.format(host.cpuPercent / 100) : "—" },
    {
      label: "RAM",
      value: memory ? percent.format(Number(used) / Number(memory.totalBytes)) : "—",
      detail: memory && `${size(used, true)} of ${size(memory.totalBytes, true)}`,
    },
    {
      label: "Disk",
      value: disk ? `${free > 0 && free < 0.01 ? "<1%" : percent.format(free)} free` : "—",
      detail: disk && `${size(disk.availableBytes, false)} of ${size(disk.totalBytes, false)}`,
      low: disk && free <= 0.1,
    },
  ];
}
