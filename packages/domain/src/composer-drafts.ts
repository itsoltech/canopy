import { clone, create, equals, fromJsonString, toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

import { ComposerDraftWrites, type DraftMigration } from "./composer-draft-writes.ts";

export { loadComposerDraftPages } from "./composer-draft-pages.ts";

export const composerTargetKey = (target: ui.ComposerDraftTarget) =>
  JSON.stringify([target.threadId, target.projectId, target.workspaceId, target.parentThreadId]);

export const matchesComposerTarget = (target: ui.ComposerDraftTarget | undefined, key: string | undefined) =>
  Boolean(target && key && composerTargetKey(target) === key);

export const newThreadDraftTarget = create(ui.ComposerDraftTargetSchema);

export const isUnplacedComposerTarget = (target: ui.ComposerDraftTarget | undefined) =>
  Boolean(target && !target.threadId && !target.parentThreadId && !target.projectId && !target.workspaceId);

/** Ignore sync metadata when deciding whether the user edited a taken draft. */
export const sameComposerInput = (a: ui.LocalComposerDraft, b: ui.LocalComposerDraft) =>
  equals(
    ui.ComposerDraftContentSchema,
    a.draft?.content ?? create(ui.ComposerDraftContentSchema),
    b.draft?.content ?? create(ui.ComposerDraftContentSchema),
  ) &&
  a.files.length === b.files.length &&
  a.files.every((file, index) =>
    equals(ui.LocalComposerFileSchema, file, b.files[index] ?? create(ui.LocalComposerFileSchema)),
  );

export const hasComposerContent = (content: ui.ComposerDraftContent | undefined, files = 0) =>
  Boolean(
    content?.text.length || content?.mentions.length || content?.quotes.length || content?.attachments.length || files,
  );

/** Append without losing mention/citation offsets or file identities. Repeated claims are handled by the caller. */
export function mergeComposerContent(local: ui.ComposerDraftContent, incoming: ui.ComposerDraftContent) {
  const separator = local.text && incoming.text ? "\n\n" : "";
  const offset = local.text.length + separator.length;
  const ids = new Set(local.attachments.map((a) => a.id));

  const sameInstance =
    !local.provider ||
    !incoming.provider ||
    (local.provider === incoming.provider &&
      (local.providerProfileId || "native") === (incoming.providerProfileId || "native"));

  return create(ui.ComposerDraftContentSchema, {
    ...incoming,
    ...local,
    agentRole: local.agentRole || incoming.agentRole,
    model: local.model ?? (sameInstance ? incoming.model : undefined),
    effort: local.effort ?? (sameInstance ? incoming.effort : undefined),
    serviceTier: local.serviceTier ?? (sameInstance ? incoming.serviceTier : undefined),
    permissionMode: local.permissionMode ?? incoming.permissionMode,
    advisor: local.advisor ?? incoming.advisor,
    provider: local.provider || incoming.provider,
    providerProfileId: local.provider ? local.providerProfileId : incoming.providerProfileId,
    clientRequestId: incoming.clientRequestId,
    text: local.text + separator + incoming.text,
    mentions: [
      ...local.mentions,
      ...incoming.mentions.map((m) => ({ ...m, start: m.start + offset, end: m.end + offset })),
    ],
    quotes: [
      ...local.quotes,
      ...incoming.quotes.map((q) => ({
        ...q,
        start: q.start === undefined ? undefined : q.start + offset,
        end: q.end === undefined ? undefined : q.end + offset,
      })),
    ],
    attachments: [...local.attachments, ...incoming.attachments.filter((a) => !ids.has(a.id))],
  });
}

const maxAge = 30 * 86400_000;
const maxBytes = 4 * 1024 * 1024;
const maxEntries = 100;

/** The app provides a scoped atomic storage adapter. No transcript, worker or diagnostic cache sees drafts. */
export class ComposerLocalStore {
  #entries = new Map<string, ui.LocalComposerDraft>();
  #listeners = new Set<() => void>();
  #keys = new Map<string, Set<() => void>>();
  #serialized = new Map<string, string>();
  #dirty = new Set<string>();
  #writes: ComposerDraftWrites;
  #timer: ReturnType<typeof setTimeout> | undefined;
  error = "";
  closed = false;
  version = 0;
  snapshot = () => this.version;

  constructor(
    persist: (key: string, raw: string | null) => void | Promise<void>,
    readonly newId: () => string,
  ) {
    this.#writes = new ComposerDraftWrites(persist);
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };
  subscribeKey(target: ui.ComposerDraftTarget, listener: () => void) {
    const key = composerTargetKey(target);
    const listeners = this.#keys.get(key) ?? new Set<() => void>();
    listeners.add(listener);
    this.#keys.set(key, listeners);

    return () => {
      listeners.delete(listener);

      if (!listeners.size) this.#keys.delete(key);
    };
  }
  /** Cross-tab changes affect only their target and never rewrite another tab's data. */
  receive(key: string, raw: string | null): "accepted" | "pending" | "expired" | "invalid" {
    if (this.#dirty.has(key) || this.#writes.has(key)) return "pending";
    const had = this.#entries.has(key);

    try {
      if (raw) {
        const entry = fromJsonString(ui.LocalComposerDraftSchema, raw);

        if (!entry.draft?.target || composerTargetKey(entry.draft.target) !== key) return "invalid";

        if (Date.now() - Number(entry.touchedAtMs) >= maxAge) return "expired";
        this.#entries.set(key, entry);
        this.#serialized.set(key, raw);
      } else {
        this.#entries.delete(key);
        this.#serialized.delete(key);
      }

      this.#emitKey(key, had !== this.#entries.has(key));

      return "accepted";
    } catch {
      this.error = "Could not restore drafts. Start a new draft.";

      return "invalid";
    }
  }
  /** Import missing targets after reading per-target records, preserving their original expiry. */
  migrate(raw: string, migration: DraftMigration) {
    try {
      const loaded = fromJsonString(ui.LocalComposerDraftsSchema, raw);

      for (const entry of loaded.entries.slice(0, maxEntries)) {
        if (!entry.draft?.target || this.get(entry.draft.target)) continue;
        const key = composerTargetKey(entry.draft.target);
        const serialized = toJsonString(ui.LocalComposerDraftSchema, entry);

        if (this.receive(key, serialized) === "accepted") this.#writes.set(key, serialized);
      }

      this.#prune();
      this.#writes.migrate(migration);

      return this.#flushWrites();
    } catch {
      this.error = "Could not restore drafts. Start a new draft.";

      return false;
    }
  }
  sourceDraftIds() {
    return this.list()
      .sort((a, b) => Number(b.touchedAtMs - a.touchedAtMs))
      .flatMap((entry) => entry.draft?.id ?? [])
      .slice(0, maxEntries);
  }
  list() {
    return [...this.#entries.values()];
  }
  get(target: ui.ComposerDraftTarget) {
    return this.#entries.get(composerTargetKey(target));
  }
  make(target: ui.ComposerDraftTarget, deviceId: string, deviceName: string) {
    return (
      this.get(target) ??
      create(ui.LocalComposerDraftSchema, {
        draft: {
          id: this.newId(),
          target,
          deviceId,
          deviceName,
          content: { clientRequestId: this.newId() },
        },
        touchedAtMs: BigInt(Date.now()),
      })
    );
  }
  restoreNewThreadDraft() {
    if (this.get(newThreadDraftTarget)) return;

    const previous = this.list()
      .filter(({ draft }) => draft?.target && !draft.target.threadId && !draft.target.parentThreadId)
      .sort((a, b) => Number(b.touchedAtMs - a.touchedAtMs))[0];

    const draft = previous?.draft;

    if (!previous || !draft?.target) return;

    // Retarget the existing gateway row on its next save. Pending requests keep their original receipt and payload.
    this.put(
      create(ui.LocalComposerDraftSchema, {
        ...previous,
        draft: { ...draft, target: newThreadDraftTarget },
        mutationId: this.newId(),
        publishedContent: "",
      }),
    );

    return draft.target;
  }
  put(entry: ui.LocalComposerDraft) {
    if (this.closed) return;
    const target = entry.draft?.target;

    if (!target) return;
    const key = composerTargetKey(target);
    const previous = this.#entries.get(key);

    const next = clone(ui.LocalComposerDraftSchema, entry);
    next.touchedAtMs = previous?.touchedAtMs ?? next.touchedAtMs;

    if (previous && equals(ui.LocalComposerDraftSchema, previous, next)) return;

    if (
      !hasComposerContent(entry.draft?.content, entry.files.length) &&
      !entry.pendingSend.length &&
      !entry.pendingSwitch.length &&
      !entry.pendingCreate.length &&
      !entry.pendingForm
    ) {
      this.remove(target);

      return;
    }

    next.touchedAtMs = BigInt(Date.now());
    this.#entries.set(key, next);
    this.#dirty.add(key);
    this.#save();
    this.#emitKey(key, !previous);
  }
  remove(target: ui.ComposerDraftTarget) {
    if (this.closed) return;
    const key = composerTargetKey(target);

    if (!this.#entries.delete(key)) return;
    this.#serialized.delete(key);
    this.#dirty.delete(key);
    this.#writes.set(key, null);
    this.#save();
    this.#emitKey(key, true);
  }
  #save() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.flush(), 250);
  }
  #materializeDirty() {
    if (!this.#dirty.size) return;

    for (const key of this.#dirty) {
      const entry = this.#entries.get(key);

      if (!entry) continue;
      const raw = toJsonString(ui.LocalComposerDraftSchema, entry);
      this.#serialized.set(key, raw);
      this.#writes.set(key, raw);
    }

    this.#dirty.clear();
  }
  #prune() {
    this.#materializeDirty();

    const sorted = this.list()
      .filter((e) => Date.now() - Number(e.touchedAtMs) < maxAge)
      .sort((a, b) => Number(b.touchedAtMs - a.touchedAtMs));

    let bytes = 0;
    const kept = new Set<string>();

    for (const entry of sorted) {
      if (!entry.draft?.target) continue;
      const key = composerTargetKey(entry.draft.target);
      const size = (this.#serialized.get(key)?.length ?? 0) * 2;

      if (bytes + size > maxBytes || kept.size >= maxEntries) continue;
      bytes += size;
      kept.add(key);
    }

    for (const [key, entry] of this.#entries)
      if (!kept.has(key) && entry.draft?.target) this.remove(entry.draft.target);
  }
  flush() {
    clearTimeout(this.#timer);

    if (this.closed) return false;
    this.#prune();

    return this.#flushWrites();
  }
  #flushWrites() {
    const result = this.#writes.flush();

    const report = (saved: boolean) => {
      this.error = saved ? "" : "Could not keep this draft after closing the app. Free some storage, then retry.";

      return saved;
    };

    return result instanceof Promise ? result.then(report) : report(result);
  }
  async checkpoint() {
    return this.flush();
  }
  dispose() {
    const saved = this.flush();
    this.closed = true;
    clearTimeout(this.#timer);
    this.#listeners.clear();
    this.#keys.clear();

    return saved;
  }
  #emitKey(key: string, membership: boolean) {
    for (const listener of this.#keys.get(key) ?? []) listener();

    if (membership) this.#emit();
  }
  #emit() {
    this.version++;

    for (const listener of this.#listeners) listener();
  }
}
