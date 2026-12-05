import type { Item, ui } from "@canopy/contracts";

interface ItemEntry {
  readonly item: Item;
  readonly firstSeq: bigint;
  readonly completedAt: ui.TimelineItem["completedAt"];
}

/** An item with the items that name it as parent (subagent work), as the timeline builds it. */
export interface ItemNode extends ItemEntry {
  readonly children: readonly ItemNode[];
}

/** Nests items under their parents, keeping order; unknown parents leave an item on top. */
export function itemNodes(entries: readonly ui.TimelineItem[]): ItemNode[] {
  const items = entries.flatMap(({ item, firstSeq, completedAt }) => (item ? [{ item, firstSeq, completedAt }] : []));
  const ids = new Set(items.map(({ item }) => item.itemId));
  const children = new Map<string, ItemEntry[]>();
  const top: ItemEntry[] = [];

  for (const entry of items) {
    const { item } = entry;
    const parent = item.parentItemId;

    if (!parent || parent === item.itemId || !ids.has(parent)) top.push(entry);
    else {
      const group = children.get(parent);

      if (group) group.push(entry);
      else children.set(parent, [entry]);
    }
  }

  const node = (entry: ItemEntry, seen: Set<string>): ItemNode => {
    const id = entry.item.itemId;
    seen.add(id);

    return {
      ...entry,
      children: (children.get(id) ?? []).filter((c) => !seen.has(c.item.itemId)).map((c) => node(c, seen)),
    };
  };

  return top.map((item) => node(item, new Set()));
}
