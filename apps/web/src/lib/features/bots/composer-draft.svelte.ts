import { create, equals } from "@bufbuild/protobuf";
import { bots, type Mention, ui } from "@canopy/contracts";
import { BotComposerSync } from "@canopy/client-state/bot-draft";
import type { AttachmentLimits } from "@canopy/domain";
import { composerTurnContent } from "#lib/features/threads/composer-turn-content.ts";
import { AttachmentDraft } from "#lib/features/attachments/draft.svelte.ts";
import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
import { trimValue } from "#lib/features/mentions/editor.ts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";
import { draftOf, toWire } from "#lib/features/quotes/quote.ts";

/** Per-bot pending uploads survive unmounts; the canonical message is saved to the gateway. */
export class BotComposerDraft {
  text = $state("");
  mentions = $state<Mention[]>([]);
  loaded = $state(false);
  error = $state("");
  conflict = $state(false);
  sending = $state(false);
  readonly files: AttachmentDraft;
  readonly sync: BotComposerSync;
  readonly quoteKey: string;
  #appliedId = $state<string>();
  #restored: bots.BotComposerDraft | undefined;
  #editing = false;

  get requestId() {
    return this.#appliedId;
  }

  constructor(
    readonly botId: string,
    limits: () => AttachmentLimits,
  ) {
    this.quoteKey = `bot:${botId}`;
    this.files = new AttachmentDraft(limits, { botId, onUploaded: () => this.persist() });
    const path = `/api/bots/${encodeURIComponent(botId)}/draft`;
    this.sync = new BotComposerSync(
      botId,
      {
        isConflict: (cause) => cause instanceof HttpError && cause.status === 409,
        load: async () => decode(bots.BotComposerDraftSchema, await requestJson("GET", path)),
        save: async (draft, revision) =>
          decode(
            bots.BotComposerDraftSchema,
            await requestJson(
              "PUT",
              path,
              encode(
                bots.SaveBotDraftRequestSchema,
                create(bots.SaveBotDraftRequestSchema, { botId, draft, expectedRevision: revision }),
              ),
            ),
          ),
      },
      () => crypto.randomUUID(),
      () => !this.sending && !this.files.blocker,
    );
    this.sync.subscribe(() => this.#receive());
  }

  #receive() {
    this.loaded = this.sync.loaded;
    this.error = this.sync.error;
    this.conflict = this.sync.conflict;
    const next = this.sync.value;

    if (this.#editing || !this.loaded || (next.clientRequestId && this.#appliedId === next.clientRequestId)) return;
    this.#appliedId = next.clientRequestId;
    const restored = composerTurnContent(next, next.text);
    this.text = restored.text;
    this.mentions = restored.mentions;
    this.files.clear();
    this.files.files = restored.files;
    this.files.place(this.mentions);
    useQuoteDrafts().place(this.quoteKey, restored.quotes);
    // Displaying an older quote or file as an inline chip is not an edit.
    this.#restored = this.#editorValue();
  }

  #editorValue() {
    return create(bots.BotComposerDraftSchema, {
      text: this.text,
      mentions: this.files.wire(this.mentions),
      attachments: this.files.attached.flatMap((f) => f.attachment ?? []),
      quotes: useQuoteDrafts().wire(this.quoteKey),
    });
  }

  persist() {
    this.files.place(this.mentions);

    if (!this.loaded || this.sending) return;
    const draft = this.#editorValue();

    if (this.#restored && equals(bots.BotComposerDraftSchema, this.#restored, draft)) return;
    this.#restored = undefined;
    this.#editing = true;

    try {
      this.sync.update(draft);
      this.#appliedId = this.sync.value.clientRequestId;
    } finally {
      this.#editing = false;
    }
  }

  /** Snapshot the message for immediate display. Only the saved revision can be submitted. */
  prepare() {
    if (!this.loaded || this.sending || this.files.blocker) return;
    this.persist();
    const draft = this.sync.value;
    const trimmed = trimValue({ text: draft.text, mentions: draft.mentions, quotes: draft.quotes.map(draftOf) });

    if (!trimmed.text && !trimmed.quotes?.length && !draft.attachments.length) return;

    return {
      id: draft.clientRequestId,
      text: trimmed.text,
      mentions: trimmed.mentions,
      quotes: (trimmed.quotes ?? []).map((q) => create(ui.QuoteSchema, toWire(q))),
      attachments: draft.attachments,
    };
  }

  async saveForSend(requestId: string) {
    // The synchronizer reports save errors to the editor. Never send an intervening replacement.
    const saved = await this.sync.outgoing().catch(() => undefined);

    if (!saved || (requestId && requestId !== saved.clientRequestId)) return;
    // Older drafts can acquire their first request id in outgoing().
    this.#appliedId = saved.clientRequestId;

    return saved;
  }
}

const drafts = new Map<string, BotComposerDraft>();

export function botComposerDraft(botId: string, limits: () => AttachmentLimits): BotComposerDraft {
  let draft = drafts.get(botId);

  if (!draft) {
    draft = new BotComposerDraft(botId, limits);
    drafts.set(botId, draft);
  }

  return draft;
}
