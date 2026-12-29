import {
  creativeResourcePath,
  parseCreativePreview,
  type CreativeLayer,
  type CreativePreview,
  type CreativeSelection,
} from "@canopy/domain/creative-preview";
import type { TimelineView } from "@canopy/domain/timeline-view";
import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
import { creativeVideoUrl, readCreativeLayers, readCreativePreview } from "./resources.ts";

type Render = {
  preview: CreativePreview;
  src: string;
};

function seekFrame(preview: CreativePreview, frame: number) {
  return Math.max(preview.from, Math.min(preview.to - 1, frame));
}

export class CreativeSession {
  render = $state.raw<Render>();
  selection = $state.raw<CreativeSelection>();
  frame = $state(0);
  pending = $state(false);
  error = $state("");
  layerError = $state("");
  loadingLayers = $state(false);
  layers = $state.raw<CreativeLayer[]>([]);
  layerCount = $state(0);
  #rows = new WeakMap<CreativeLayer, number>();
  #index?: AbortController;
  #stream?: AbortController;
  retryVersion?: (() => Promise<void>) | undefined;
  // A breadcrumb of IDs, never retaining videos, waveforms or old layer lists.
  #newer = $state<string[]>([]);
  #visited = new Set<string>();

  constructor(readonly target: WorkspaceFileTarget) {}

  get newer() {
    return this.#newer.at(-1);
  }

  sourceRow(layer: CreativeLayer) {
    return this.#rows.get(layer);
  }

  invalidate(message = "") {
    this.#index?.abort();
    this.#stream?.abort();
    this.pending = this.loadingLayers = false;
    this.render = this.selection = undefined;
    this.layers = [];
    this.layerCount = 0;
    this.#newer = [];
    this.#visited.clear();
    this.retryVersion = undefined;
    this.error = message;
  }

  async open(request: TimelineView, source?: string, direction?: "older" | "newer") {
    this.#index?.abort();
    const controller = new AbortController();
    this.#index = controller;
    const { signal } = controller;
    const id = request.revision;
    const active = this.render;
    const seek = !direction && request.frame !== undefined && active && !this.error && !this.layerError;
    this.pending = true;
    this.error = "";
    this.retryVersion = undefined;

    try {
      // Following the playhead must not re-download an immutable layer list.
      if (seek && active.preview.revision === id) {
        this.place(active.preview, request);

        return;
      }

      const file = id ? { ...this.target, path: creativeResourcePath(this.target.path, id, "manifest") } : this.target;
      const preview = source === undefined ? await readCreativePreview(file, signal) : parseCreativePreview(source);

      if (signal.aborted) return;
      const current = this.render?.preview;

      if ((id && preview.revision !== id) || (direction && preview.composition !== current?.composition))
        throw new Error("The requested version does not match this preview. Reload the latest version.");

      if (seek && active.preview.revision === preview.revision) {
        this.place(active.preview, request);

        return;
      }

      if (direction === "older" && this.#visited.has(preview.revision))
        throw new Error("The version history contains a loop. Generate a new preview.");

      const src = await creativeVideoUrl(this.target, preview, signal);

      if (signal.aborted) return;

      if (direction === "older" && current) {
        this.#newer.push(current.revision);
        this.#visited.add(current.revision);
      } else if (direction === "newer") {
        this.#newer.pop();
        this.#visited.delete(preview.revision);
      } else {
        this.#newer = [];
        this.#visited.clear();
      }

      this.place(preview, request);
      this.render = { preview, src };
      this.#stream?.abort();
      this.#stream = new AbortController();
      void this.loadLayers(preview, this.#stream.signal);
    } catch (error) {
      if (!signal.aborted) {
        if (direction) this.retryVersion = () => this.open(request, source, direction);
        this.error = error instanceof Error ? error.message : "Canopy could not open this preview. Reload it.";
      }
    } finally {
      if (!signal.aborted) this.pending = false;
    }
  }

  private place(next: CreativePreview, request: TimelineView) {
    const current = this.render?.preview;
    const ratio = current && current.composition === next.composition ? next.fps / current.fps : undefined;
    const keep = request.frame === undefined && ratio !== undefined;
    const at = keep ? Math.round(this.frame * ratio) : (request.frame ?? next.from);
    const selection = this.selection;
    this.frame = seekFrame(next, at);
    this.selection = undefined;

    if (keep && selection) {
      // A layer's name is not an identity across edits. Keep only the overlapping time span.
      const from = Math.max(next.from, Math.round(selection.from * ratio));
      const to = Math.min(next.to, Math.round(selection.to * ratio));

      if (to > from) this.selection = { from, to };
    } else if (request.frame !== undefined) {
      if (this.frame !== request.frame || (request.end !== undefined && request.end > next.to))
        this.error = "The requested frames are outside this render. Generate a preview that includes them.";
      else if (request.end !== undefined) this.selection = { from: request.frame, to: request.end };
    }
  }

  private async loadLayers(preview: CreativePreview, signal: AbortSignal) {
    this.layerCount = 0;
    this.layers = [];
    this.layerError = "";
    this.loadingLayers = preview.layers === "detected";
    this.#rows = new WeakMap();
    let row = 0;

    try {
      await readCreativeLayers(this.target, preview, signal, (batch) => {
        if (signal.aborted) return;

        // Only the count is reactive. Appending a batch must not copy earlier batches.
        for (const layer of batch) {
          if (layer.from < preview.to && layer.from + layer.durationInFrames > preview.from) {
            // Source offsets refer to the unfiltered stream, including scenes outside this cut.
            this.#rows.set(layer, row);
            this.layers.push(layer);
          }

          row++;
        }

        this.layerCount = this.layers.length;
      });
    } catch (cause) {
      if (!signal.aborted)
        this.layerError = cause instanceof Error ? cause.message : "Some layers could not load. Reload the preview.";
    } finally {
      if (!signal.aborted) this.loadingLayers = false;
    }
  }
}
