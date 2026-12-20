import { create, toJsonString } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";

export interface BotDraftTransport {
  load(): Promise<bots.BotComposerDraft>;
  save(draft: bots.BotComposerDraft, revision: bigint): Promise<bots.BotComposerDraft>;
  isConflict?(cause: Error): boolean;
}

const empty = (draft: bots.BotComposerDraft) =>
  !draft.text && !draft.mentions.length && !draft.quotes.length && !draft.attachments.length;

/** Serial, revision-checked gateway writes shared by web and mobile. Never writes browser/device storage. */
export class BotComposerSync {
  value: bots.BotComposerDraft;
  loaded = false;
  error = "";
  #conflict: Error | undefined;
  #dirty = false;
  #baseEmpty = true;
  #reloading = false;
  #version = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saving: Promise<void> | undefined;
  #listeners = new Set<() => void>();

  constructor(
    readonly botId: string,
    readonly transport: BotDraftTransport,
    readonly newId: () => string,
    readonly canRefresh: () => boolean = () => true,
  ) {
    this.value = create(bots.BotComposerDraftSchema, { botId });
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };

  #notify() {
    for (const listener of this.#listeners) listener();
  }

  get conflict() {
    return this.#conflict !== undefined;
  }

  async load(): Promise<void> {
    if (this.#saving || this.#reloading || !this.canRefresh()) return;

    if (!this.#dirty) await this.#read();
    else if (this.error) await this.flush().catch(() => {});
  }

  async #read(afterSend = false): Promise<void> {
    // A new owner message can invalidate a read that is still in flight.
    const version = ++this.#version;

    try {
      const draft = await this.transport.load();

      if (this.#version !== version || draft.revision < this.value.revision || (!afterSend && !this.canRefresh()))
        return;
      this.value = draft;
      this.#baseEmpty = empty(draft);
      this.#dirty = false;
      this.loaded = true;
      this.error = "";
      this.#conflict = undefined;
    } catch {
      // An unavailable background refresh does not invalidate a usable editor.
      if (this.#version !== version || (this.loaded && !this.#dirty)) return;
      this.error = "Could not load the draft. Check the connection and try again.";
    }

    this.#notify();
  }

  update(draft: bots.BotComposerDraft): void {
    const next = create(bots.BotComposerDraftSchema, {
      ...draft,
      botId: this.botId,
      revision: this.value.revision,
      clientRequestId: this.value.clientRequestId,
    });

    if (
      !this.loaded ||
      toJsonString(bots.BotComposerDraftSchema, next) === toJsonString(bots.BotComposerDraftSchema, this.value)
    )
      return;
    this.value = { ...next, clientRequestId: this.newId() };
    this.#dirty = true;
    this.#version += 1;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      void this.flush().catch(() => {});
    }, 350);
    this.#notify();
  }

  #save(draft: bots.BotComposerDraft) {
    // On resume, check whether the other device has sent its message before attempting another write.
    if (this.#conflict) return this.#reconcile(draft, this.#conflict);

    return this.transport.save(draft, draft.revision).catch((cause: Error) => {
      const conflict =
        this.transport.isConflict?.(cause) ?? (cause instanceof ConnectError && cause.code === Code.FailedPrecondition);

      if (!conflict) throw cause;

      return this.#reconcile(draft, cause);
    });
  }

  async #reconcile(draft: bots.BotComposerDraft, cause: Error) {
    const latest = await this.transport.load();

    if (latest.revision <= draft.revision) throw cause;

    // Protect remote edits and never restore text or files from a draft another device may have sent.
    if (!empty(latest) || (!this.#baseEmpty && !empty(draft))) {
      this.#conflict = cause;
      throw cause;
    }

    // Keep the new request id and revision even if the retry loses its reply.
    this.#conflict = undefined;
    this.value = { ...this.value, revision: latest.revision };

    if (empty(draft) || this.value.clientRequestId !== draft.clientRequestId) return latest;

    return this.transport.save(this.value, latest.revision);
  }

  /** Leaving the chat only needs to finish a scheduled autosave. */
  flushPending(): void {
    if (this.#timer !== undefined) void this.flush().catch(() => {});
  }

  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;

    if (this.#saving) {
      await this.#saving;

      return this.flush();
    }

    if (!this.#dirty) return;
    const version = ++this.#version;
    this.#saving = this.#save(this.value)
      .then((saved) => {
        this.#baseEmpty = empty(saved);
        this.value = { ...this.value, revision: saved.revision };
        this.#dirty = this.#version !== version;
        this.error = "";
        this.#conflict = undefined;
      })
      .catch((cause: Error) => {
        const message = cause instanceof ConnectError ? cause.rawMessage : cause.message;
        this.error = message || "Could not save the draft. Check the connection and retry.";
        throw cause;
      })
      .finally(() => {
        this.#saving = undefined;
        this.#notify();
      });
    await this.#saving;

    if (this.#dirty) await this.flush();
  }

  /** The message stays in the draft until acknowledged. Transport failures preserve it and its request id. */
  async outgoing(): Promise<bots.BotComposerDraft> {
    if (!this.loaded) throw new Error("Wait for the draft to load.");
    await this.flush();

    if (!this.value.clientRequestId) this.value = { ...this.value, clientRequestId: this.newId() };

    return this.value;
  }

  async sent(sent: bots.BotComposerDraft): Promise<void> {
    if (sent.clientRequestId !== this.value.clientRequestId) return;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#version += 1;
    this.value = create(bots.BotComposerDraftSchema, { botId: this.botId, revision: sent.revision + 1n });
    this.#baseEmpty = true;
    this.#dirty = false;
    this.error = "";
    this.#conflict = undefined;
    this.#notify();
    await this.#read(true);
  }

  /** Explicitly replace local edits with the saved draft after a revision conflict. */
  async reload(): Promise<void> {
    if (this.#reloading || !this.canRefresh()) return;
    const version = this.#version;
    this.#reloading = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;

    try {
      await this.#saving?.catch(() => {});

      if (this.#version === version && this.canRefresh()) await this.#read();
    } finally {
      this.#reloading = false;
    }
  }
}
