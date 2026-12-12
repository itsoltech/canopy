/** Metadata candidates first, then a smaller budget for checkouts that belong to this repository. */
export const OVERLAP_CANDIDATES = 64;
export const OVERLAP_PEERS = 16;
export const OVERLAP_PATHS = 30;
export const OVERLAP_BYTES = 128 * 1024;
export const OVERLAP_DEADLINE_MS = 12_000;
export const OVERLAP_RECENT_SECONDS = 24 * 60 * 60;

export function overlapPath(path: string) {
  return (
    !!path &&
    path.length <= 4096 &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    !path.includes("\uFFFD") &&
    !/^[a-z]:/i.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git")
  );
}
