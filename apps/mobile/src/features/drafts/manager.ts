import type { DraftPlacement } from "./DraftPlacement";
import type { ReviewLinks } from "../trackers/review-links";
import type { ui } from "@canopy/contracts";
import { ComposerLocalStore, composerTargetKey, newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { MobileRemoteDrafts } from "./remote";
import { MobileComposerState } from "./store";

const sharedDraftKey = composerTargetKey(newThreadDraftTarget);
const WATCH_RETRY_INITIAL_MS = 2_000;
const WATCH_RETRY_MAX_MS = 30_000;

export class MobileDrafts {
  readonly remote = new MobileRemoteDrafts();
  #revision = 0n;
  #initialized = false;
  #live = new Map<string, MobileComposerState>();
  #remote = new Set<() => void>();
  subscribeRemote = (listener: () => void) => {
    this.#remote.add(listener);

    return () => {
      this.#remote.delete(listener);
    };
  };
  async watch(api: Client<typeof ui.GatewayService>, signal: AbortSignal) {
    let delay = WATCH_RETRY_INITIAL_MS;

    while (!signal.aborted) {
      try {
        for await (const change of api.watchComposerDrafts(
          { afterRevision: this.#revision, includeInitial: true },
          { signal, timeoutMs: 0 },
        )) {
          delay = WATCH_RETRY_INITIAL_MS;
          const unchanged = change.revision === this.#revision;
          const ownEcho = this.#initialized && Boolean(change.deviceId) && change.deviceId === this.deviceId;
          const alreadyLoaded = !this.#initialized && this.remote.peek()?.changeRevision === change.revision;
          this.#revision = change.revision;
          this.#initialized = true;

          if (unchanged || ownEcho || alreadyLoaded) continue;
          this.remote.invalidate();
          const sourceDraftIds = this.local.sourceDraftIds();

          if (!this.#remote.size && !sourceDraftIds.length) continue;

          const page = await this.remote.load(api, this.deviceId, false, sourceDraftIds);

          for (const move of page.moves) {
            for (const entry of this.local.list())
              if (entry.draft?.id === move.id && entry.draft.target) this.get(entry.draft.target).acceptMove(move);
          }

          for (const listener of this.#remote) listener();
        }
      } catch (cause) {
        if (ConnectError.from(cause).code === Code.Unimplemented) return;
      }

      if (signal.aborted) return;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };

        const timer = setTimeout(done, delay);
        signal.addEventListener("abort", done, { once: true });

        if (signal.aborted) done();
      });
      delay = Math.min(WATCH_RETRY_MAX_MS, delay * 2);
    }
  }
  async close() {
    await this.placement.close();
    await this.reviewLinks.close();
    await this.local.dispose();
    this.#live.clear();
  }
  removeThread(threadId: string) {
    for (const entry of this.local.list()) {
      const target = entry.draft?.target;

      if (!target || (target.threadId !== threadId && target.parentThreadId !== threadId)) continue;
      const key = composerTargetKey(target);
      this.#live.get(key)?.clear();
      this.#live.delete(key);
      this.local.remove(target);
    }

    void this.flush();
  }
  constructor(
    readonly local: ComposerLocalStore,
    readonly deviceId: string,
    readonly deviceName: string,
    readonly reviewLinks: ReviewLinks,
    readonly placement: DraftPlacement,
  ) {}
  flush() {
    return this.local.checkpoint();
  }
  get(target: ui.ComposerDraftTarget) {
    const key = composerTargetKey(target);
    let current = this.#live.get(key);

    if (!current) {
      if (this.#live.size >= 100) {
        const idle = [...this.#live].find(
          ([cachedKey, value]) =>
            cachedKey !== sharedDraftKey &&
            !value.pendingSend &&
            !value.pendingCreate &&
            !value.files.current.some((f) => !f.attachment && !f.error),
        );

        if (idle) this.#live.delete(idle[0]);
      }

      current = new MobileComposerState(this.local.make(target, this.deviceId, this.deviceName), this.local);
      this.#live.set(key, current);
    }

    return current;
  }
}
