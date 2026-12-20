import { create } from "@bufbuild/protobuf";
import { ItemStatus, ui } from "@canopy/contracts";
import { updateTaskRows } from "./background-tasks/thread-tasks.ts";
import { validateThreadBatch } from "./thread-sync.ts";
import { loadedThreadDelta, orderThreadTurns } from "./history-pages.ts";

/** Apply the complete batch before publishing its checkpoint to a cache writer. */
export function applyThreadBatch(base: ui.ThreadSnapshot, batch: ui.ThreadSyncBatch) {
  const cursor = base.syncCursor;

  if (!cursor || cursor.epoch !== batch.epoch || cursor.threadId !== batch.threadId)
    throw new Error("Thread sequence identity mismatch");

  if (batch.appliedSeq <= cursor.appliedSeq) {
    validateThreadBatch(batch, batch.baseSeq);

    return base;
  }

  validateThreadBatch(batch, cursor.appliedSeq);
  const last = batch.records.at(-1)?.value;

  const next =
    last?.case === "thread" && batch.records.every((record) => !record.removed && record.value.case === "thread")
      ? { ...base, thread: last.value }
      : updateTaskRows(applyBatchRecords(base, batch.records), batch.records);

  return {
    ...next,
    syncCursor: create(ui.ThreadSyncCursorSchema, {
      threadId: batch.threadId,
      epoch: batch.epoch,
      appliedSeq: batch.appliedSeq,
    }),
    cursor: `range:${batch.epoch}:${batch.appliedSeq}`,
    lastSeq: next.thread?.lastSeq ?? base.lastSeq,
  };
}

const compareTimelineItems = (a: ui.TimelineItem, b: ui.TimelineItem) =>
  Number(b.inherited) - Number(a.inherited) || (a.firstSeq < b.firstSeq ? -1 : a.firstSeq > b.firstSeq ? 1 : 0);

/** Fast path for streaming batches that only update existing items in place (and optional thread metadata). */
function applyInPlaceItems(base: ui.ThreadSnapshot, records: ui.ThreadSyncRecord[]): ui.ThreadSnapshot | undefined {
  let thread = base.thread;
  let items: ui.TimelineItem[] | undefined;

  for (const record of records) {
    if (record.removed) return undefined;
    const { value } = record;

    if (value.case === "thread") {
      thread = value.value;
      continue;
    }

    if (value.case !== "item") return undefined;
    const incoming = value.value;
    const itemId = incoming.item?.itemId;

    if (!itemId) return undefined;
    const list = items ?? base.items;
    let index = -1;

    // Streaming updates almost always target the tail of the timeline.
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]?.item?.itemId === itemId) {
        index = i;
        break;
      }
    }

    if (index < 0) return undefined;
    const previous = list[index]!;

    if (previous.inherited !== incoming.inherited || previous.firstSeq !== incoming.firstSeq) return undefined;

    if (!items) items = [...base.items];
    items[index] = incoming;
  }

  return items || thread !== base.thread ? { ...base, thread, ...(items && { items }) } : base;
}

function unknownTimelineItem(id: string, position: bigint) {
  return create(ui.TimelineItemSchema, {
    firstSeq: position,
    item: {
      itemId: id,
      status: ItemStatus.COMPLETED,
      content: {
        case: "agentMessage",
        value: { text: "This item is unavailable in this version of Canopy." },
      },
    },
  });
}

function applyBatchRecords(base: ui.ThreadSnapshot, records: ui.ThreadSyncRecord[]) {
  const fast = applyInPlaceItems(base, records);

  if (fast) return loadedThreadDelta(base, fast);

  let next = { ...base };
  let turns: Map<string, ui.ThreadSnapshot["turns"][number]> | undefined;
  let items: Map<string, ui.TimelineItem> | undefined;
  let notices: Map<string, ui.ThreadSnapshot["notices"][number]> | undefined;
  let interactions: Map<string, ui.ThreadSnapshot["interactions"][number]> | undefined;
  let steers: Map<string, ui.ThreadSnapshot["steers"][number]> | undefined;
  let deliveries: Map<string, ui.ThreadSnapshot["busDeliveries"][number]> | undefined;
  let firstByThread: Map<string, bigint> | undefined;

  const ensureTurns = () => (turns ??= new Map(base.turns.map((v) => [v.id, v])));
  const ensureItems = () => (items ??= new Map(base.items.map((v) => [v.item?.itemId ?? "", v])));
  const ensureNotices = () => (notices ??= new Map(base.notices.map((v) => [v.seq.toString(), v])));
  const ensureInteractions = () => (interactions ??= new Map(base.interactions.map((v) => [v.requestId, v])));
  const ensureSteers = () => (steers ??= new Map(base.steers.map((v) => [v.id, v])));
  const ensureDeliveries = () => (deliveries ??= new Map(base.busDeliveries.map((v) => [v.callId, v])));

  const firstSeqForThread = (fromThreadId: string): bigint | undefined => {
    if (!firstByThread) {
      firstByThread = new Map();

      for (const entry of base.items) {
        if (!firstByThread.has(entry.fromThreadId)) firstByThread.set(entry.fromThreadId, entry.firstSeq);
      }
    }

    return firstByThread.get(fromThreadId);
  };

  for (const record of records) {
    const separator = record.key.indexOf(":");
    const kind = record.key.slice(0, separator).replace(/^legacy_/, "");
    const id = record.key.slice(separator + 1);

    if (record.removed) {
      switch (kind) {
        case "turn":
          ensureTurns().delete(id);
          break;
        case "item":
          ensureItems().delete(id);
          break;
        case "notice":
          ensureNotices().delete(id);
          break;
        case "interaction":
          ensureInteractions().delete(id);
          break;
        case "steer":
          ensureSteers().delete(id);
          break;
        case "delivery":
          ensureDeliveries().delete(id);
          break;
        case "goal":
          next.goal = undefined;
          break;
      }

      continue;
    }

    const value = record.value;

    switch (value.case) {
      case "thread":
        next.thread = value.value;
        break;
      case "turn":
        ensureTurns().set(value.value.id, value.value);
        break;
      case "item":
        if (value.value.item) {
          const item = value.value;
          const itemMap = ensureItems();
          const firstSeq = base.historyItemsHasMore ? firstSeqForThread(item.fromThreadId) : undefined;

          const outside =
            base.historyItemsHasMore &&
            !itemMap.has(item.item!.itemId) &&
            (firstSeq !== undefined ? item.firstSeq < firstSeq : item.inherited);

          if (!outside) itemMap.set(item.item!.itemId, item);
        }

        break;
      case "notice":
        ensureNotices().set(value.value.seq.toString(), value.value);
        break;
      case "interaction":
        ensureInteractions().set(value.value.requestId, value.value);
        break;
      case "goal":
        next.goal = value.value;
        break;
      case "steer":
        ensureSteers().set(value.value.id, value.value);
        break;
      case "busDelivery":
        ensureDeliveries().set(value.value.callId, value.value);
        break;
      default:
        if (kind === "item") {
          const itemMap = ensureItems();

          if (!itemMap.has(id)) itemMap.set(id, unknownTimelineItem(id, record.position));
        }
    }
  }

  next = {
    ...next,
    ...(turns && { turns: orderThreadTurns([...turns.values()]) }),
    ...(items && { items: [...items.values()].sort(compareTimelineItems) }),
    ...(notices && { notices: [...notices.values()].slice(-200) }),
    ...(interactions && { interactions: [...interactions.values()] }),
    ...(steers && { steers: [...steers.values()] }),
    ...(deliveries && { busDeliveries: [...deliveries.values()] }),
  };

  return loadedThreadDelta(base, next);
}
