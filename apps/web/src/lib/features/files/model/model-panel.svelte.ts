import { getContext, setContext } from "svelte";
import { modelViewOf, showModel, resolveModelView, type ModelRequest, type ModelView } from "@canopy/domain/model-view";
import type { TimelineEntry } from "#lib/features/threads/thread-types.ts";
import type { ModelTarget } from "./load.ts";

const PANEL = Symbol("model-panel");

type Panel = () => ModelPanel;

export const provideModelPanel = (read: Panel) => setContext(PANEL, read);
export const useModelPanel = () => getContext<Panel | undefined>(PANEL);

const requests = new WeakMap<TimelineEntry, ModelView | undefined>();

function request(entry: TimelineEntry) {
  if (
    entry.inherited ||
    entry.item.content.case !== "agentBusCall" ||
    entry.item.content.value.toolName !== showModel.name
  )
    return;

  if (!requests.has(entry)) requests.set(entry, modelViewOf(entry.item));

  return requests.get(entry);
}

/** A page-local selection. Neither restoring a workspace nor reading its history can start a transfer. */
export class ModelPanel {
  opened = $state(false);
  following = $state(false);
  source = $state.raw<ModelTarget>();
  command = $state.raw<ModelView>();
  change = $state.raw<ModelView>();
  latest = $state.raw<ModelView>();
  refresh = $state(0);
  #history: ModelRequest[] = [];
  #cursor = -1n;
  #refreshAt = -1n;
  #readThrough = -1n;

  constructor(
    readonly threadId: string,
    readonly reveal: () => void,
  ) {}

  sync(entries: readonly TimelineEntry[], hidden: ReadonlySet<string>) {
    const history: ModelRequest[] = [];

    for (const entry of entries) {
      const view = request(entry);

      if (view && !hidden.has(entry.turnId)) history.push({ id: entry.id, seq: entry.firstSeq, view });
    }

    const last = history.at(-1);

    if (last?.id === this.#history.at(-1)?.id && history.length === this.#history.length) return;
    this.#history = history;

    if (!last) {
      this.latest = undefined;

      return;
    }

    const { command, refreshAt } = resolveModelView(history, history.length - 1);
    this.latest = command;
    this.#refreshAt = refreshAt;

    if (last.seq <= this.#cursor) return;
    this.#cursor = last.seq;

    if (this.opened && this.following) this.present(true);
  }

  plan(path: string) {
    const index = this.#history.findLastIndex((entry) => entry.view.path === path);

    return index >= 0 ? resolveModelView(this.#history, index).plan : undefined;
  }

  historical(id: string) {
    const index = this.#history.findIndex((entry) => entry.id === id);

    return index >= 0 ? resolveModelView(this.#history, index).command : undefined;
  }

  open(source: ModelTarget, command?: ModelView) {
    if ("threadId" in source && source.threadId !== this.threadId) return;
    this.source = source;
    this.change = undefined;

    if (!command && "threadId" in source)
      command = this.latest?.path === source.path ? this.latest : this.plan(source.path);
    this.command = command;
    this.#readThrough = this.#cursor;
    this.following = false;
    this.reveal();
  }

  present(live = false) {
    const command = this.latest;

    if (!command) return;
    const source = this.source;

    this.change = undefined;

    if (!source || !("threadId" in source) || source.path !== command.path)
      this.source = { threadId: this.threadId, path: command.path };
    else if (this.#refreshAt > this.#readThrough) this.refresh++;
    else if (live) {
      // A camera move must not restart the clip or reapply an earlier seek.
      this.change = resolveModelView(this.#history, this.#history.length - 1, this.#readThrough).command;
    }

    this.#readThrough = this.#cursor;
    this.command = command;
  }

  follow(enabled: boolean) {
    this.following = enabled;

    if (enabled) this.present();
  }

  close() {
    this.opened = false;
    this.following = false;
    this.source = undefined;
    this.command = undefined;
    this.change = undefined;
  }
}
