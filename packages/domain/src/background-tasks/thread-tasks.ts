import { ItemStatus, type ui } from "@canopy/contracts";

/** The supplement is disjoint from the timeline. Loading older history takes ownership of rows it encounters. */
export function applyRunningTasks(snapshot: ui.ThreadSnapshot, page: ui.RunningTaskPage) {
  if (!page.items.length && (!page.reset || !snapshot.supplementalTasks.length)) return snapshot;
  const prior = page.reset ? [] : snapshot.supplementalTasks;
  const loaded = new Set(snapshot.items.filter((item) => !item.inherited).map((item) => item.item?.itemId));

  const extra = page.items.filter(
    (row) => !row.inherited && row.item?.content.case === "backgroundTask" && !loaded.has(row.item.itemId),
  );

  if (!extra.length && !snapshot.supplementalTasks.length) return snapshot;

  return { ...snapshot, supplementalTasks: [...prior, ...extra] };
}

/** A task may outlive its turn and be updated outside both history windows. Keep its final output open. */
export function updateTaskRows(snapshot: ui.ThreadSnapshot, records: ui.ThreadSyncRecord[]) {
  let tasks: Map<string, ui.TimelineItem> | undefined;

  const current = () =>
    (tasks ??= new Map(snapshot.supplementalTasks.map((entry) => [entry.item?.itemId ?? "", entry])));

  for (const record of records) {
    if (record.removed && record.key.startsWith("item:")) {
      if (tasks || snapshot.supplementalTasks.length) current().delete(record.key.slice(5));
      continue;
    }

    if (record.value.case !== "item") continue;
    const entry = record.value.value;
    const item = entry.item;

    if (entry.inherited || item?.content.case !== "backgroundTask") continue;

    // A task started since the cached cursor may already be on the initial list when replay adds its timeline row.
    if (snapshot.items.some((row) => !row.inherited && row.item?.itemId === item.itemId)) {
      if (tasks || snapshot.supplementalTasks.length) current().delete(item.itemId);
      continue;
    }

    const previous = current().get(item.itemId);

    if (previous ? previous.lastSeq <= entry.lastSeq : item.status === ItemStatus.IN_PROGRESS)
      current().set(item.itemId, entry);
  }

  return tasks ? { ...snapshot, supplementalTasks: [...tasks.values()] } : snapshot;
}

/** Oldest first, regardless of which page supplied a task. */
export function threadTaskItems(snapshot: ui.ThreadSnapshot | undefined) {
  if (!snapshot) return [];

  const tasks = snapshot.items.filter((entry) => !entry.inherited && entry.item?.content.case === "backgroundTask");

  if (!snapshot.supplementalTasks.length) return tasks;

  return tasks
    .concat(snapshot.supplementalTasks)
    .sort((a, b) => (a.firstSeq === b.firstSeq ? 0 : a.firstSeq < b.firstSeq ? -1 : 1));
}
