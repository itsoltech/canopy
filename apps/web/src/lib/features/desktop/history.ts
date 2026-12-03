import { fromBinary, toBinary, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import { threadCacheTail } from "@canopy/client-state/thread-cache-tail";

let generation = "";
let lifetime = 0;
let botDirectory: ReadonlyMap<string, string> | undefined;
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; next?: () => void }>();

/** No bridge means memory-only browser use. Never persist conversation content in browser storage. */
export async function loadHistory<D extends DescMessage>(schema: D, key: string): Promise<MessageShape<D> | undefined> {
  const started = lifetime;

  try {
    const value = await window.canopyDesktop?.history?.read(key);

    if (!value || started !== lifetime) return undefined;
    const first = generation !== value.generation;
    generation = value.generation;

    if (first && botDirectory) void reconcileBotHistory(botDirectory);

    return value.bytes ? fromBinary(schema, value.bytes, { readUnknownFields: false }) : undefined;
  } catch {
    return undefined;
  }
}

export function saveThreadHistory(snapshot: ui.ThreadSnapshot) {
  if (snapshot.thread && !snapshot.thread.deletedAt)
    saveHistory(`thread_${snapshot.thread.id}`, () => toBinary(ui.ThreadSnapshotSchema, threadCacheTail(snapshot)));
}

export function saveBotHistory(view: bots.BotCachedView) {
  saveHistory(view.key, () => toBinary(bots.BotCachedViewSchema, view));
}

function saveHistory(key: string, encode: () => Uint8Array) {
  if (!generation || !window.canopyDesktop?.history) return;
  const heldGeneration = generation;

  const write = () => {
    const timer = setTimeout(() => {
      const next = pending.get(key)?.next;
      pending.delete(key);
      next?.();
    }, 2000);

    pending.set(key, { timer });
    void window.canopyDesktop?.history?.write(heldGeneration, key, encode()).catch(() => {});
  };

  const held = pending.get(key);

  if (held) held.next = write;
  else write();
}

export function removeHistory(key: string) {
  const held = pending.get(key);

  if (held) clearTimeout(held.timer);
  pending.delete(key);
  void window.canopyDesktop?.history?.remove(key).catch(() => {});
}

export async function reconcileBotHistory(directory: ReadonlyMap<string, string>) {
  botDirectory = directory;
  const bridge = window.canopyDesktop?.history;
  const started = lifetime;

  if (!bridge?.reconcileBots) return;

  // A new window can learn about a reset on the sidebar before opening any cached history.
  try {
    const fence = generation || (await bridge.generation?.());

    if (!fence || started !== lifetime || botDirectory !== directory) return;
    generation = fence;
    await bridge.reconcileBots?.(fence, [...directory.keys()], Object.fromEntries(directory));
  } catch {
    // Older shells and a closing window can drop the optional cache reconciliation.
  }
}

export function clearHistory() {
  lifetime++;
  botDirectory = undefined;
  generation = "";

  for (const entry of pending.values()) clearTimeout(entry.timer);
  pending.clear();
  void window.canopyDesktop?.history?.clear().catch(() => {});
}
