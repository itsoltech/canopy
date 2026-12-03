import { expect, test } from "bun:test";
import { create, toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { ComposerLocalStore, composerTargetKey } from "@canopy/domain/composer-drafts";
import { receiveWebDraft, restoreWebDrafts } from "../src/lib/features/drafts/storage.ts";

class MemoryStorage {
  #values = new Map<string, string>();
  get length() {
    return this.#values.size;
  }
  clear() {
    this.#values.clear();
  }
  key(index: number) {
    return [...this.#values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.#values.get(key) ?? null;
  }
  setItem(key: string, raw: string) {
    this.#values.set(key, raw);
  }
  removeItem(key: string) {
    this.#values.delete(key);
  }
}

function record(threadId: string, text: string, daysAgo: number) {
  const target = create(ui.ComposerDraftTargetSchema, { threadId });

  const entry = create(ui.LocalComposerDraftSchema, {
    touchedAtMs: BigInt(Date.now() - daysAgo * 86_400_000),
    draft: { target, content: { text } },
  });

  return {
    target,
    entry,
    key: "scope:" + composerTargetKey(target),
    raw: toJsonString(ui.LocalComposerDraftSchema, entry),
  };
}

test("startup removes consecutive expired keys and a delayed expiry event preserves the other tab's replacement", () => {
  const storage = new MemoryStorage();
  const local = new ComposerLocalStore(() => {}, crypto.randomUUID);
  const a = record("a", "expired A", 31);
  const b = record("b", "expired B", 31);
  const current = record("b", "edited in another tab", 0);
  storage.setItem(a.key, a.raw);
  storage.setItem(b.key, b.raw);
  storage.setItem("other", "unrelated");
  restoreWebDrafts(local, storage, "scope");
  expect(storage.getItem(a.key)).toBeNull();
  expect(storage.getItem(b.key)).toBeNull();
  expect(storage.getItem("other")).toBe("unrelated");

  storage.setItem(current.key, current.raw);
  receiveWebDraft(local, storage, "scope:", current.key, current.raw);
  expect(receiveWebDraft(local, storage, "scope:", b.key, b.raw)).toBe("expired");
  expect(storage.getItem(current.key)).toBe(current.raw);
  expect(local.get(current.target)?.draft?.content?.text).toBe("edited in another tab");
});

test("a tab retrying a failed migration respects another tab's completed migration and edits", () => {
  const storage = new MemoryStorage();
  const a = record("a", "snapshot A", 1);
  const b = record("b", "snapshot B", 1);

  const legacy = toJsonString(
    ui.LocalComposerDraftsSchema,
    create(ui.LocalComposerDraftsSchema, { entries: [a.entry, b.entry] }),
  );

  storage.setItem("scope", legacy);
  let full = true;

  const store = () =>
    new ComposerLocalStore((key, raw) => {
      if (full) throw new DOMException("Full", "QuotaExceededError");

      if (raw === null) storage.removeItem("scope:" + key);
      else storage.setItem("scope:" + key, raw);
    }, crypto.randomUUID);

  const first = store();
  restoreWebDrafts(first, storage, "scope");
  expect(storage.getItem("scope")).toBe(legacy);
  full = false;
  const second = store();
  restoreWebDrafts(second, storage, "scope");
  expect(storage.getItem("scope")).toBeNull();
  second.remove(a.target);
  const updated = record("b", "updated B", 0);
  second.put(updated.entry);
  expect(second.flush()).toBe(true);
  const durable = storage.getItem(b.key);

  expect(first.flush()).toBe(true);
  expect(storage.getItem(a.key)).toBeNull();
  expect(storage.getItem(b.key)).toBe(durable);
  expect(first.get(b.target)?.draft?.content?.text).toBe("updated B");
});
