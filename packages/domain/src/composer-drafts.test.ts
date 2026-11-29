import { expect, test } from "bun:test";
import { create, toJsonString } from "@bufbuild/protobuf";
import { PermissionMode, Provider, ui } from "@canopy/contracts";
import {
  ComposerLocalStore,
  composerTargetKey,
  matchesComposerTarget,
  mergeComposerContent,
  sameComposerInput,
} from "./composer-drafts.ts";

test("incoming drafts match the entire composer target, including new and side threads", () => {
  const target = create(ui.ComposerDraftTargetSchema, { projectId: "project", workspaceId: "workspace" });
  const key = composerTargetKey(target);
  expect(matchesComposerTarget(target, key)).toBe(true);

  for (const patch of [
    { projectId: "other" },
    { workspaceId: "other" },
    { parentThreadId: "parent" },
    { threadId: "thread" },
  ])
    expect(matchesComposerTarget(create(ui.ComposerDraftTargetSchema, { ...target, ...patch }), key)).toBe(false);
  const side = create(ui.ComposerDraftTargetSchema, { ...target, parentThreadId: "parent" });
  expect(matchesComposerTarget(side, composerTargetKey(side))).toBe(true);
  expect(
    matchesComposerTarget(
      create(ui.ComposerDraftTargetSchema, { ...side, parentThreadId: "other" }),
      composerTargetKey(side),
    ),
  ).toBe(false);
  expect(matchesComposerTarget(undefined, key)).toBe(false);
  expect(matchesComposerTarget(target, undefined)).toBe(false);
});

test("take-over notice input comparison ignores sync metadata and detects text, quotes and pending files", () => {
  const before = create(ui.LocalComposerDraftSchema, { draft: { content: { text: "Kept edits" } } });
  expect(
    sameComposerInput(
      before,
      create(ui.LocalComposerDraftSchema, {
        ...before,
        touchedAtMs: 9n,
        draft: create(ui.ComposerDraftSchema, { ...(before.draft ?? create(ui.ComposerDraftSchema)), revision: 2n }),
      }),
    ),
  ).toBe(true);

  for (const content of [{ text: "Next edit" }, { text: "Kept edits", quotes: [{ text: "Quote" }] }])
    expect(sameComposerInput(before, create(ui.LocalComposerDraftSchema, { draft: { content } }))).toBe(false);
  expect(
    sameComposerInput(
      before,
      create(ui.LocalComposerDraftSchema, {
        ...before,
        files: [create(ui.LocalComposerFileSchema, { key: "upload" })],
      }),
    ),
  ).toBe(false);
});

test("move receipt requests stay bounded and newest first before persistence or cross-tab pruning", () => {
  const store = new ComposerLocalStore(
    () => {},
    () => crypto.randomUUID(),
  );

  const ids: string[] = [];

  for (let index = 0; index < 102; index++) {
    const target = create(ui.ComposerDraftTargetSchema, { threadId: String(index) });

    const entry = create(ui.LocalComposerDraftSchema, {
      draft: { id: crypto.randomUUID(), target, content: { text: "Draft" } },
      touchedAtMs: BigInt(Date.now() - 1000 + index),
    });

    if (index % 2) store.put(entry);
    else store.receive(composerTargetKey(target), toJsonString(ui.LocalComposerDraftSchema, entry));

    if (entry.draft) ids.push(entry.draft.id);
  }

  const expected = store
    .list()
    .sort((a, b) => Number(b.touchedAtMs - a.touchedAtMs))
    .slice(0, 100)
    .flatMap((entry) => entry.draft?.id ?? []);

  expect(store.sourceDraftIds()).toEqual(expected);
  expect(store.sourceDraftIds()).toHaveLength(100);
  expect(store.sourceDraftIds()).not.toContain(ids[0]);
  store.dispose();
});

test("drafts survive storage reload with citations, notes, uploads and explicit choices isolated by target", () => {
  const disk = new Map<string, string>();

  const store = new ComposerLocalStore(
    (key, raw) => {
      if (raw) disk.set(key, raw);
      else disk.delete(key);
    },
    () => crypto.randomUUID(),
  );

  const target = create(ui.ComposerDraftTargetSchema, { threadId: crypto.randomUUID() });
  const entry = store.make(target, "phone", "iPhone");

  if (!entry.draft) throw new Error("Missing draft");
  entry.draft.content = create(ui.ComposerDraftContentSchema, {
    text: "Prompt [quote]",
    model: "model",
    effort: "high",
    permissionMode: PermissionMode.ASK,
    provider: Provider.CODEX,
    clientRequestId: entry.draft.content?.clientRequestId ?? "",
    mentions: [{ name: "file-key", start: 0, end: 6 }],
    quotes: [{ text: "Quoted text", comment: "Keep this note", start: 7, end: 14 }],
  });
  entry.files = [
    create(ui.LocalComposerFileSchema, {
      key: "file-key",
      name: "image.png",
      kind: "image",
      attachment: { id: "uploaded-id" },
    }),
    create(ui.LocalComposerFileSchema, { key: "pending", name: "pending.txt", kind: "file" }),
  ];
  entry.pendingSend = new Uint8Array([1, 2, 3]);
  entry.mutationId = "durable-mutation";
  entry.publishedContent = "published";
  store.put(entry);
  store.flush();
  const touched = store.get(target)?.touchedAtMs;
  store.put(entry);
  expect(store.get(target)?.touchedAtMs).toBe(touched);

  const restored = new ComposerLocalStore(
    () => {},
    () => crypto.randomUUID(),
  );

  for (const [key, raw] of disk) restored.receive(key, raw);
  expect(restored.get(target)?.draft).toEqual(entry.draft);
  expect(restored.get(target)?.files).toEqual(entry.files);
  expect(restored.get(target)?.pendingSend).toEqual(entry.pendingSend);
  expect(restored.get(target)?.mutationId).toBe("durable-mutation");
  const other = create(ui.ComposerDraftTargetSchema, { projectId: "project", workspaceId: "workspace" });
  expect(restored.get(other)).toBeUndefined();
  const pending = store.make(other, "phone", "iPhone");
  pending.pendingCreate = new Uint8Array([4, 5]);
  store.put(pending);
  store.flush();

  for (const [key, raw] of disk) restored.receive(key, raw);
  expect(restored.get(other)?.pendingCreate).toEqual(pending.pendingCreate);
  const switchTarget = create(ui.ComposerDraftTargetSchema, { threadId: "another-thread" });
  const switched = store.make(switchTarget, "phone", "iPhone");
  switched.pendingSwitch = new Uint8Array([6, 7]);
  store.put(switched);
  store.flush();

  for (const [key, raw] of disk) restored.receive(key, raw);
  expect(restored.get(switchTarget)?.pendingSwitch).toEqual(switched.pendingSwitch);
  expect(restored.get(switchTarget)?.pendingSend.byteLength).toBe(0);
  restored.remove(switchTarget);
  restored.remove(other);
  restored.remove(target);
  restored.flush();
  expect(restored.list()).toEqual([]);
  store.dispose();
  restored.dispose();
});

test("two tabs persist independent targets and notify only the changed target", () => {
  const disk = new Map<string, string>();

  const persist = (key: string, raw: string | null) => {
    if (raw) disk.set(key, raw);
    else disk.delete(key);
  };

  const a = new ComposerLocalStore(persist, () => crypto.randomUUID());
  const b = new ComposerLocalStore(persist, () => crypto.randomUUID());
  const first = create(ui.ComposerDraftTargetSchema, { threadId: "first" });
  const second = create(ui.ComposerDraftTargetSchema, { threadId: "second" });
  let membership = 0;
  let other = 0;
  a.subscribe(() => membership++);
  a.subscribeKey(second, () => other++);
  const entry = a.make(first, "web", "Computer");

  if (!entry.draft?.content) throw new Error("Missing content");
  entry.draft.content.text = "A";
  a.put(entry);
  a.put(entry);
  entry.draft.content.text = "A edited";
  a.put(entry);
  const incoming = b.make(second, "web", "Computer");

  if (!incoming.draft?.content) throw new Error("Missing content");
  incoming.draft.content.text = "B";
  b.put(incoming);
  b.flush();
  a.flush();
  expect(disk.size).toBe(2);
  expect(membership).toBe(1);
  expect(other).toBe(0);

  for (const [key, raw] of disk) a.receive(key, raw);
  expect(a.get(second)?.draft?.content?.text).toBe("B");
  expect(other).toBe(1);
  b.remove(second);
  b.flush();
  expect(disk.size).toBe(1);
  a.dispose();
  b.dispose();
});

test("append preserves both prompts and ranges; incoming explicit choices fill unset local choices", () => {
  const local = create(ui.ComposerDraftContentSchema, { text: "Local", permissionMode: PermissionMode.ASK });

  const incoming = create(ui.ComposerDraftContentSchema, {
    text: "Incoming",
    agentRole: "code-reviewer",
    model: "model",
    effort: "high",
    serviceTier: "ultrafast",
    permissionMode: PermissionMode.FULL_AUTO,
    mentions: [{ name: "file-id", start: 0, end: 8 }],
    quotes: [{ text: "Quote", comment: "Note", start: 0, end: 8 }],
    attachments: [{ id: "file-id" }],
    clientRequestId: "stable-send",
  });

  const merged = mergeComposerContent(local, incoming);
  expect(merged.text).toBe("Local\n\nIncoming");
  expect(merged.agentRole).toBe("code-reviewer");
  expect(merged.mentions[0]?.start).toBe(7);
  expect(merged.quotes[0]?.start).toBe(7);
  expect(merged.quotes[0]?.comment).toBe("Note");
  expect(merged.model).toBe("model");
  expect(merged.serviceTier).toBe("ultrafast");
  expect(
    mergeComposerContent(create(ui.ComposerDraftContentSchema, { serviceTier: "default" }), incoming).serviceTier,
  ).toBe("default");
  expect(merged.permissionMode).toBe(PermissionMode.ASK);
  expect(merged.clientRequestId).toBe("stable-send");
  const native = create(ui.ComposerDraftContentSchema, { provider: Provider.CODEX });

  const instance = create(ui.ComposerDraftContentSchema, {
    ...incoming,
    provider: Provider.CODEX,
    providerProfileId: "work",
  });

  const nativeMerge = mergeComposerContent(native, instance);
  expect(nativeMerge.providerProfileId).toBe("");
  expect(nativeMerge.model).toBeUndefined();
  expect(nativeMerge.effort).toBeUndefined();
  expect(nativeMerge.serviceTier).toBeUndefined();
});

test("scope disposal fences delayed writes and expiry/count bound the durable store", () => {
  let writes = 0;

  const store = new ComposerLocalStore(
    () => {
      writes++;
    },
    () => crypto.randomUUID(),
  );

  for (let index = 0; index < 101; index++) {
    const entry = store.make(create(ui.ComposerDraftTargetSchema, { threadId: String(index) }), "phone", "iPhone");

    if (entry.draft?.content) entry.draft.content.text = "Unsent";
    store.put(entry);
  }

  store.flush();
  expect(store.list()).toHaveLength(100);
  store.dispose();
  const previous = writes;
  store.flush();
  expect(writes).toBe(previous);
});
