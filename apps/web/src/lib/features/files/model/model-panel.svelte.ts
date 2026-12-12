import { getContext, setContext } from "svelte";
import { modelViewOf, showModel, type ModelView } from "@canopy/domain/model-view";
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

type ModelRequest = { id: string; seq: bigint; view: ModelView };

function mergeScene(previous: ModelView, next: ModelView): ModelView {
  const { rig, shadows, studio, intensity, select, isolate, hidden, animation } = next;
  const { time, ...player } = previous.animation ?? {};
  const seek = animation?.clip === undefined || animation.clip === player.clip;

  return {
    ...previous,
    ...(rig !== undefined && { rig }),
    ...(studio !== undefined && { studio }),
    ...(shadows !== undefined && { shadows }),
    ...(intensity !== undefined && { intensity }),
    ...(select !== undefined && { select }),
    ...(isolate !== undefined && { isolate }),
    ...(hidden && { hidden }),
    ...(animation && { animation: { ...player, ...(seek && time !== undefined && { time }), ...animation } }),
    focus: next.focus ?? false,
  };
}

// Recover the plan for this exact path, including a refresh followed by a camera move in one batch.
function resolve(history: readonly ModelRequest[], index: number, after = -1n) {
  const last = history[index]!.view;
  const path = last.path;
  let mode: ModelView["mode"];
  let view: ModelView["view"];
  let projection: ModelView["view"];
  let lighting: boolean | undefined;
  let azimuth: number | undefined;
  let elevation: number | undefined;
  let zoom: number | undefined;
  let expected: ModelView["expected"];
  let checks: ModelView["checks"];
  let unit: ModelView["unit"];
  let tolerance: number | undefined;
  let refreshAt = -1n;
  let scene: ModelView = { path };

  for (let i = 0; i <= index; i++) {
    const { view: next, seq } = history[i]!;

    if (next.path !== path || seq <= after) continue;
    scene = mergeScene(scene, next);
    expected = next.expected ?? expected;
    checks = next.checks ?? checks;
    unit = next.unit ?? unit;
    tolerance = next.tolerance ?? tolerance;

    if (next.refresh) refreshAt = seq;
    lighting = next.lighting ?? lighting;

    const orbit =
      next.view === "iso" || next.azimuth !== undefined || next.elevation !== undefined || next.zoom !== undefined;

    mode = next.mode ?? (mode === "cad" && orbit ? "solid" : mode);

    if (mode === "cad") {
      if (next.mode) projection = "top";

      if (next.view && next.view !== "iso") projection = next.view;
      continue;
    }

    if (next.view) {
      view = next.view;
      azimuth = elevation = undefined;
    }

    zoom = next.zoom ?? zoom;
    azimuth = next.azimuth ?? azimuth;
    elevation = next.elevation ?? elevation;
  }

  const plan: ModelView = {
    path,
    ...(expected && { expected }),
    ...(checks && { checks }),
    ...(unit && { unit }),
    ...(tolerance !== undefined && { tolerance }),
  };

  const camera =
    mode === "cad"
      ? { ...(projection && { view: projection }) }
      : {
          ...(view && { view }),
          ...(zoom !== undefined && { zoom }),
          ...(azimuth !== undefined && { azimuth }),
          ...(elevation !== undefined && { elevation }),
        };

  const command: ModelView = {
    ...scene,
    ...plan,
    ...camera,
    ...(mode && { mode }),
    ...(lighting !== undefined && { lighting }),
    ...(last.caption && { caption: last.caption }),
  };

  return { command, plan, refreshAt };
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

    const { command, refreshAt } = resolve(history, history.length - 1);
    this.latest = command;
    this.#refreshAt = refreshAt;

    if (last.seq <= this.#cursor) return;
    this.#cursor = last.seq;

    if (this.opened && this.following) this.present(true);
  }

  plan(path: string) {
    const index = this.#history.findLastIndex((entry) => entry.view.path === path);

    return index >= 0 ? resolve(this.#history, index).plan : undefined;
  }

  historical(id: string) {
    const index = this.#history.findIndex((entry) => entry.id === id);

    return index >= 0 ? resolve(this.#history, index).command : undefined;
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
      this.change = resolve(this.#history, this.#history.length - 1, this.#readThrough).command;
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
