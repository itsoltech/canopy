import { getContext, setContext } from "svelte";
import { showTimeline, timelineViewOf, type TimelineView } from "@canopy/domain/timeline-view";
import type { TimelineEntry } from "#lib/features/threads/thread-types.ts";

const PANEL = Symbol("creative-panel");

type Panel = () => CreativePanel;

export const provideCreativePanel = (read: Panel) => setContext(PANEL, read);
export const useCreativePanel = () => getContext<Panel | undefined>(PANEL);

/** Viewing the transcript never fetches a preview or starts playback. */
export class CreativePanel {
  opened = $state(false);
  following = $state(false);
  width = $state<number>();
  command = $state.raw<TimelineView>();
  latest = $state.raw<TimelineView>();
  #lastId = "";

  constructor(
    readonly threadId: string,
    private readonly reveal: () => void,
  ) {}

  sync(entries: readonly TimelineEntry[], hidden: ReadonlySet<string>) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      const { content } = entry.item;

      if (
        content.case !== "agentBusCall" ||
        content.value.toolName !== showTimeline.name ||
        entry.inherited ||
        hidden.has(entry.turnId)
      )
        continue;

      if (this.#lastId === entry.id) return;
      const view = timelineViewOf(entry.item);

      if (!view) continue;

      this.#lastId = entry.id;
      this.latest = view;

      if (this.opened && this.following) this.command = view;

      return;
    }

    this.latest = undefined;
    this.#lastId = "";

    if (this.following) this.command = undefined;
  }

  open(view: TimelineView) {
    this.following = false;
    this.command = view;
    this.reveal();
  }

  follow(enabled: boolean) {
    this.following = enabled;

    if (enabled && this.latest) this.command = this.latest;
  }

  close() {
    this.opened = false;
    this.following = false;
    this.command = undefined;
  }
}
