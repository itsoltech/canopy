/** Numbers and spans of time as the timeline shows them, the same on every client. */
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { ItemStatus, type ContextCompaction } from "@canopy/contracts";

export { connectorStatus, connectorAccessSummary } from "./connector-display.ts";

export { formatAge, formatRelative } from "./relative-time.ts";

/** Calendar day in the device's local time, shared by thread timeline projections. */
export function dayKey(timestamp: Timestamp | undefined): string {
  if (!timestamp) return "";
  const date = timestampDate(timestamp);

  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

const UNITS = [
  [1e3, "K"],
  [1e6, "M"],
  [1e9, "B"],
  [1e12, "T"],
] as const;

const tenths = (value: number) => Math.round(value * 10) / 10;

/** 1234 → "1.2K", 12000 → "12K": compact English notation with one decimal at most (Hermes has no compact Intl). */
export function formatCount(value: bigint | number): string {
  const n = Number(value);

  for (let at = UNITS.length - 1; at >= 0; at--) {
    const [size, unit] = UNITS[at]!;

    if (Math.abs(n) < size) continue;
    const scaled = tenths(n / size);
    const next = UNITS[at + 1];

    return next && Math.abs(scaled) >= 1000 ? `${Math.sign(n)}${next[1]}` : `${scaled}${unit}`;
  }

  return `${tenths(n)}`;
}

// Hermes groups Number values but does not implement BigInt locale formatting.
const tokenCount = (value: bigint) =>
  value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value).toLocaleString() : value.toLocaleString();

/** An early token count is a snapshot, not evidence that the operation finished. */
export function compactionDisplay(compaction: ContextCompaction, status: ItemStatus, turnEnded: boolean) {
  if (status === ItemStatus.IN_PROGRESS && !turnEnded) return { label: "Compacting context…", running: true };

  if (status === ItemStatus.FAILED) return { label: "Context compaction failed", running: false };

  if (status === ItemStatus.INTERRUPTED || status === ItemStatus.IN_PROGRESS || status === ItemStatus.DECLINED)
    return { label: "Context compaction interrupted", running: false };

  return { label: compactionLabel(compaction), running: false };
}

/** The provider can report either side of compaction independently. Zero is a measured count. */
function compactionLabel({ preTokens, postTokens }: ContextCompaction): string {
  if (postTokens !== undefined) {
    const after = `${tokenCount(postTokens)} ${postTokens === 1n ? "token" : "tokens"}`;

    return preTokens === undefined
      ? `Context compacted to ${after}`
      : `Context compacted from ${tokenCount(preTokens)} to ${after}`;
  }

  if (preTokens !== undefined)
    return `Context compacted from ${tokenCount(preTokens)} ${preTokens === 1n ? "token" : "tokens"}`;

  return "Context compacted";
}

/** 3500 → "3.5s", 125000 → "2m 5s". */
export function formatDuration(ms: bigint | number): string {
  const total = Number(ms);

  if (total < 1000) return `${total}ms`;
  const seconds = total / 1000;

  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);

  return `${minutes}m ${Math.round(seconds % 60)}s`;
}

/** A span of time for "Worked for …": 12000 → "12s", 134000 → "2m 14s", 3780000 → "1h 3m" (whole units, at least 1s). */
export function formatSpan(ms: bigint | number): string {
  const seconds = Math.max(1, Math.floor(Number(ms) / 1000));

  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function formatBytes(bytes: bigint | number): string {
  const value = Number(bytes);

  if (value < 1024) return `${value} B`;

  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;

  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

/** Pretty-prints JSON; returns the input unchanged when it is not JSON. */
export function prettyJson(json: string): string {
  if (!json) return "";

  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}
