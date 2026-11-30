import type { ui } from "@canopy/contracts";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { scanImport } from "./api.ts";
import { agentCliName, counted } from "./labels.ts";

/**
 * The first-run suggestion (docs/import.md, "Wejścia i telefon"): an empty home with a worker that can import
 * offers its CLI threads once. One scan per worker and page load; the owner can dismiss it for good.
 */

const DISMISSED = "canopy:import-suggestion";

// The gateway retains import scans for 30 minutes (ScanImportResponse).
const SCAN_TTL_MS = 30 * 60_000;

const scans = new Map<string, Promise<ui.ScanImportResponse | undefined>>();

export function canPreviewImport(worker: ui.Worker): boolean {
  return !worker.nodeId && worker.owned && worker.online && !worker.revokedAt && worker.cliImport;
}

export function importPreviewHref(workerId: string): string {
  return `/settings/import?${new URLSearchParams({ worker: workerId, preview: "1" })}`;
}

/** The worker's scan, once per page load; undefined when it can't be scanned (offline, old, busy). */
export function suggestionScan(workerId: string): Promise<ui.ScanImportResponse | undefined> {
  let scan = scans.get(workerId);

  if (!scan) {
    scan = scanImport(workerId).catch(() => undefined);
    scans.set(workerId, scan);
  }

  return scan;
}

/** Reuses a scan already requested by the suggestion without starting a new one. */
export async function reusableSuggestionScan(
  workerId: string,
  version?: bigint,
): Promise<ui.ScanImportResponse | undefined> {
  const scan = await scans.get(workerId);

  if (
    scan?.workerId !== workerId ||
    !scan.scannedAt ||
    (version !== undefined && scan.workerConfigVersion > 0n && scan.workerConfigVersion !== version)
  )
    return undefined;
  const age = Date.now() - timestampMs(scan.scannedAt);

  return age >= 0 && age < SCAN_TTL_MS ? scan : undefined;
}

export function suggestionDismissed(): boolean {
  return localStorage.getItem(DISMISSED) === "dismissed";
}

export function dismissSuggestion(): void {
  localStorage.setItem(DISMISSED, "dismissed");
}

/** Sentence parts around the worker name in the first-run import suggestion. */
export function suggestionText(scan: ui.ScanImportResponse) {
  const overview = scan.overview;
  const found = overview.filter((o) => o.threads > 0);
  const total = found.reduce((sum, o) => sum + o.threads, 0);

  if (total === 0) {
    const projects = scan.projects.filter((project) => project.available).length;

    return projects ? { prefix: "T3 Code on", suffix: `has ${counted(projects, "project")}.` } : undefined;
  }

  const names = [...new Set(found.map((o) => agentCliName(o.agentCli)))];
  const clis = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");

  return { prefix: `${clis} on`, suffix: `${names.length === 1 ? "has" : "have"} ${counted(total, "thread")}.` };
}
