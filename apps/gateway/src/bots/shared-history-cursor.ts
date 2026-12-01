import { createHash } from "node:crypto";

export interface SharedHistoryReference {
  turnId?: string;
  attachments?: readonly { id: string }[];
}

/** Match admitted turns and the file references still visible in their messages. */
export function sharedHistoryCursor(messages: readonly SharedHistoryReference[], turnId: string) {
  const turns = new Map<string, Set<string>>();

  for (const message of messages) {
    if (!message.turnId) continue;
    const files = turns.get(message.turnId) ?? new Set<string>();

    for (const file of message.attachments ?? []) files.add(file.id);
    turns.set(message.turnId, files);
  }

  const path = createHash("sha256");

  const append = (id: string, files?: ReadonlySet<string>) => {
    path.update(id);

    for (const file of [...(files ?? [])].sort()) path.update("/").update(file);
  };

  for (const [id, files] of turns) if (id !== turnId) append(id, files);
  const parentCursor = path.copy().digest("hex");
  append(turnId, turns.get(turnId));

  return { parentCursor, cursor: path.digest("hex") };
}
