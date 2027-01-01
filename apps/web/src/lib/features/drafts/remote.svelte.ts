import type { ui } from "@canopy/contracts";
import { loadComposerDraftPages } from "@canopy/domain/composer-drafts";
import { listDrafts } from "./api.ts";
import { webDrafts } from "./local.svelte.ts";
import { subscribeDraftChanges } from "./invalidation.ts";

/** One bounded list and one refresh per client, shared by composer tabs and sidebar markers. */
class RemoteDrafts {
  rows = $state.raw<ui.ComposerDraft[]>([]);
  next = $state("");
  threadIds = $state.raw<ReadonlySet<string>>(new Set());
  #revision: bigint | undefined;
  #scope = "";
  #loaded = false;
  #pending: Promise<void> | undefined;
  #users = 0;
  #stop: (() => void) | undefined;
  async load(more = false): Promise<void> {
    if (!webDrafts.ready) return;

    if (this.#scope !== webDrafts.scope) {
      this.#scope = webDrafts.scope;
      this.rows = [];
      this.threadIds = new Set();
      this.#revision = undefined;
      this.#pending = undefined;
      this.next = "";
      this.#loaded = false;
    }

    if (this.#pending) {
      await this.#pending;

      if (!more) return;
    }

    if (!more && this.#loaded) return;
    const scope = this.#scope;
    const store = webDrafts.local;
    const sourceIds = store.sourceDraftIds();
    const device = webDrafts.deviceId;

    const pending = loadComposerDraftPages(
      (token) => {
        if (store !== webDrafts.local) throw new DOMException("Draft scope changed", "AbortError");

        return listDrafts(device, "", token, sourceIds);
      },
      more ? this.next : "",
    ).then((page) => {
      if (scope !== webDrafts.scope || store !== webDrafts.local) return;
      webDrafts.acceptMoves(page.moves);
      this.#revision = page.changeRevision;

      if (this.threadIds.size !== page.threadIds.length || page.threadIds.some((id) => !this.threadIds.has(id)))
        this.threadIds = new Set(page.threadIds);
      this.rows = more
        ? [...new Map([...this.rows, ...page.drafts].map((row) => [row.id, row])).values()].slice(0, 100)
        : page.drafts;
      this.next = page.nextPageToken;
      this.#loaded = true;
    });

    this.#pending = pending;

    try {
      await pending;
    } finally {
      if (this.#pending === pending) this.#pending = undefined;
    }
  }
  subscribe() {
    this.#users++;

    if (this.#users === 1)
      this.#stop = subscribeDraftChanges((change) => {
        const pending = this.#pending;
        void Promise.resolve(pending)
          .catch(() => {})
          .then(() => {
            // The initial event can race a list read that already includes this revision.
            if (change && this.#loaded && this.#scope === webDrafts.scope && this.#revision !== undefined) {
              if (change.revision === this.#revision) return;

              // Only this device's own, consecutive saves leave the remote list unchanged. A gap
              // may include another device or a failed refresh, even if the latest save was ours.
              if (
                change.deviceId &&
                change.deviceId === webDrafts.deviceId &&
                change.revision === this.#revision + 1n
              ) {
                this.#revision = change.revision;

                return;
              }
            }

            this.#loaded = false;

            return this.load();
          })
          .catch(() => {});
      });

    return () => {
      if (--this.#users === 0) {
        this.#stop?.();
        this.#stop = undefined;
      }
    };
  }
  invalidate() {
    this.#loaded = false;
  }
}

export const remoteDrafts = new RemoteDrafts();
