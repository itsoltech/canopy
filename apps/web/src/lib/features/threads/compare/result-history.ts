import { ui, type Item } from "@canopy/contracts";
import { HttpError } from "#lib/shared/http.ts";
import { bodyJson } from "#lib/shared/json.ts";
import { decode } from "#lib/shared/wire.ts";
import { loadItemContent } from "../components/items/lazy-content.ts";
import { itemContents } from "../item-content-cache.ts";

export interface Boundary {
  readonly before: string;
  readonly beforeItem: string;
  readonly version: string;
}

export async function historyPage(projectId: string, threadId: string, signal: AbortSignal, boundary?: Boundary) {
  signal.throwIfAborted();
  const query = new URLSearchParams();

  if (boundary) {
    query.set("before", boundary.before);
    query.set("beforeItem", boundary.beforeItem);
    query.set("version", boundary.version);
  }

  const response = await fetch(`/api/threads/${encodeURIComponent(threadId)}/history?${query}`, {
    signal,
    cache: "no-store",
  });

  if (!response.ok) throw new HttpError(response.status, "Could not load the thread. Try again.");
  const snapshot = decode(ui.ThreadSnapshotSchema, await bodyJson(response));
  signal.throwIfAborted();

  if (
    !projectId ||
    !threadId ||
    snapshot.thread?.deletedAt ||
    snapshot.thread?.id !== threadId ||
    snapshot.thread.projectId !== projectId ||
    (snapshot.syncCursor && snapshot.syncCursor.threadId !== threadId)
  )
    return;

  const version = snapshot.historyVersion;
  const reset = snapshot.historyReset || Boolean(boundary && boundary.version !== version);

  const previous = reset ? undefined : boundary;
  const before = snapshot.historyBeforeTurnId || previous?.before || "";
  const beforeItem = snapshot.historyBeforeItemId || previous?.beforeItem || "";
  const more = snapshot.historyHasMore || snapshot.historyItemsHasMore;

  if (more && before === (previous?.before ?? "") && beforeItem === (previous?.beforeItem ?? ""))
    throw new Error("Could not load earlier answers. Reopen this thread.");

  return { snapshot, thread: snapshot.thread, reset, next: more ? { before, beforeItem, version } : undefined };
}

export async function fullItem(threadId: string, entry: ui.TimelineItem, signal: AbortSignal): Promise<Item> {
  const reference = entry.contentRef;

  if (reference) {
    // Pin the entry until consumed. The shared cache otherwise drops an oversized
    // message as soon as its last reader leaves.
    const release = itemContents.watch(threadId, reference, () => {});

    try {
      const cached = itemContents.get(threadId, reference);

      if (cached) return cached;
      await loadItemContent(threadId, reference, signal);
      signal.throwIfAborted();
      const item = itemContents.get(threadId, reference);

      if (item) return item;
    } finally {
      release();
    }
  } else if (entry.item) return entry.item;

  throw new Error("Could not load the full answer. Try again.");
}
