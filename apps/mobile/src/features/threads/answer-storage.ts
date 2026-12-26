import * as FileSystem from "expo-file-system/legacy";

type Collection = "templates" | "dismissals" | "history";

// Pairing IDs separate gateways. Queue the whole read/modify/write, including history erasure.
let tail = Promise.resolve();
const retired = new Set<string>();

function queued<T>(scope: string, collection: Collection, operation: (file: string) => Promise<T>) {
  const task = tail.then(() => {
    const directory = collection === "history" ? FileSystem.cacheDirectory : FileSystem.documentDirectory;

    if (!directory || !/^[\w.-]+$/.test(scope)) throw new Error("Missing device storage");

    return operation(directory + "canopy-" + collection + "-v1-" + scope + ".json");
  });

  tail = task.then(
    () => undefined,
    () => undefined,
  );

  return task;
}

export function eraseHistory(scope: string) {
  return queued(scope, "history", (file) => FileSystem.deleteAsync(file, { idempotent: true }));
}

/** Revoke late writes before clearing private templates and suggestion state for a removed pairing. */
export async function forgetAnswerStorage(scope: string) {
  retired.add(scope);
  const collections: Collection[] = ["templates", "history", "dismissals"];
  await Promise.all(
    collections.map((collection) =>
      queued(scope, collection, (file) => FileSystem.deleteAsync(file, { idempotent: true })),
    ),
  );
}

export function withAnswerStorage<T>(
  scope: string,
  collection: Collection,
  work: (raw: string | null, write: (raw: string | null) => Promise<void>) => T | Promise<T>,
): Promise<T> {
  return queued(scope, collection, async (file) => {
    if (retired.has(scope)) throw new Error("Pairing removed");
    const info = await FileSystem.getInfoAsync(file);
    const raw = info.exists ? await FileSystem.readAsStringAsync(file) : null;

    return work(raw, (next) =>
      next === null ? FileSystem.deleteAsync(file, { idempotent: true }) : FileSystem.writeAsStringAsync(file, next),
    );
  });
}
