import type { ThreadFileHighlight } from "@canopy/contracts";
import type { WorkspaceFile } from "@canopy/domain/workspace-file";
import type { routedMobileClient } from "../../api/routes";

type HighlightClient = ReturnType<typeof routedMobileClient>;

interface HighlightBucket {
  entries: Map<string, { value: ThreadFileHighlight; bytes: number }>;
  bytes: number;
}

const caches = new WeakMap<HighlightClient, HighlightBucket>();
const identities = new WeakMap<WorkspaceFile, number>();

export const clearHighlights = (client: HighlightClient): void => {
  caches.delete(client);
};

let serial = 0;

function estimateHighlightBytes(value: ThreadFileHighlight): number {
  let bytes = 64 + value.sha256.length + value.draftRevision.length;

  for (const line of value.lines) bytes += 16 + line.spans.length * 16;

  return bytes;
}

export function highlightKey(document: WorkspaceFile, start: number, draft: boolean): string {
  let id = identities.get(document);

  if (id === undefined) identities.set(document, (id = ++serial));

  return `${id}:${document.file?.sha256}:${draft ? document.draftRevision : "saved"}:${start}`;
}

/** Pairing-client-scoped LRU. Keys never retain documents, sources, drafts or credentials. */
export function cachedHighlight(client: HighlightClient, key: string): ThreadFileHighlight | undefined {
  const bucket = caches.get(client);
  const entry = bucket?.entries.get(key);

  if (entry && bucket) {
    bucket.entries.delete(key);
    bucket.entries.set(key, entry);
  }

  return entry?.value;
}

export function rememberHighlight(client: HighlightClient, key: string, value: ThreadFileHighlight): void {
  let bucket = caches.get(client);

  if (!bucket) caches.set(client, (bucket = { entries: new Map(), bytes: 0 }));
  const previous = bucket.entries.get(key);

  if (previous) {
    bucket.bytes -= previous.bytes;
    bucket.entries.delete(key);
  }

  const bytes = estimateHighlightBytes(value);
  bucket.entries.set(key, { value, bytes });
  bucket.bytes += bytes;

  while (bucket.entries.size > 128 || bucket.bytes > 2 * 1024 * 1024) {
    const first = bucket.entries.entries().next().value;

    if (!first) break;
    bucket.entries.delete(first[0]);
    bucket.bytes -= first[1].bytes;
  }
}
