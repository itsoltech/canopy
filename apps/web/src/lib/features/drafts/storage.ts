import type { ComposerLocalStore } from "@canopy/domain/composer-drafts";

export function receiveWebDraft(
  local: ComposerLocalStore,
  storage: Storage,
  prefix: string,
  key: string,
  raw: string | null,
) {
  const result = local.receive(key.slice(prefix.length), raw);

  if (result === "expired" && storage.getItem(key) === raw) storage.removeItem(key);

  return result;
}

export function restoreWebDrafts(local: ComposerLocalStore, storage: Storage, legacyKey: string) {
  const prefix = legacyKey + ":";
  // Snapshot keys before deleting expired records, since removals shift storage indexes.
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));

  for (const key of keys) {
    if (key?.startsWith(prefix)) receiveWebDraft(local, storage, prefix, key, storage.getItem(key));
  }

  const legacy = storage.getItem(legacyKey);

  if (legacy !== null)
    void local.migrate(legacy, {
      alreadyCopied(key) {
        const stored = prefix + key;
        const current = storage.getItem(stored);

        if (current === null && storage.getItem(legacyKey) === legacy) return false;

        // Another tab finished this copy (and may already have edited or cleared it).
        const result = receiveWebDraft(local, storage, prefix, stored, current);

        if (result === "expired") local.receive(key, null);

        return result !== "invalid" || storage.getItem(legacyKey) !== legacy;
      },
      removeSource() {
        if (storage.getItem(legacyKey) === legacy) storage.removeItem(legacyKey);
      },
    });
}
