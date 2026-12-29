import { useEffect, useState } from "react";
import { CreativeLayerTree, type CreativeLayer, type CreativePreview } from "@canopy/domain/creative-preview";
import type { Reader } from "./usePreview";
import { readLayers } from "./resources";

export interface LayerList {
  layers: readonly CreativeLayer[];
  tree: CreativeLayerTree;
  count: number;
  visible: number;
  toggle: (index: number) => void;
  reveal: (index: number) => number;
}

interface Rows {
  list?: LayerList;
  loading: boolean;
  failed: boolean;
}

/** Only append while streaming. Publish the visible count immediately, then coalesce background updates. */
export function useLayers(api: Reader, threadId: string, path: string, preview: CreativePreview) {
  const [rows, setRows] = useState<Rows>({
    loading: preview.layers === "detected",
    failed: false,
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const layers: CreativeLayer[] = [];
    const tree = new CreativeLayerTree();
    let paint: ReturnType<typeof setTimeout> | undefined;
    let count = 0;

    // New snapshots invalidate the virtual window, but not unchanged row components.
    function snapshot(): LayerList {
      return { layers, tree, count, visible: tree.length, toggle, reveal };
    }

    function refresh() {
      const list = snapshot();
      setRows((current) => ({ ...current, list }));
    }

    function toggle(index: number) {
      if (signal.aborted) return;
      tree.toggle(index);
      refresh();
    }

    // Jumps use source numbers even when the requested layer is inside several folds.
    function reveal(index: number) {
      if (signal.aborted) return -1;
      const row = tree.row(index);

      if (row >= 0) return row;

      for (let parent = tree.parent(index); parent >= 0; parent = tree.parent(parent)) {
        if (tree.collapsed(parent)) tree.toggle(parent);
      }

      refresh();

      return tree.row(index);
    }

    function publish(loading: boolean, failed = false) {
      if (paint !== undefined) clearTimeout(paint);
      paint = undefined;

      if (signal.aborted) return;
      count = layers.length;
      tree.sync(layers, count);
      setRows({ list: snapshot(), loading, failed });
    }

    void readLayers(api, threadId, path, preview, signal, (batch) => {
      for (const layer of batch) {
        if (layer.from < preview.to && layer.from + layer.durationInFrames > preview.from) layers.push(layer);
      }

      if (!count && layers.length) publish(true);
      else if (count) paint ??= setTimeout(() => publish(true), 200);
    }).then(
      () => publish(false),
      () => publish(false, true),
    );

    return () => {
      controller.abort();

      if (paint !== undefined) clearTimeout(paint);
    };
  }, [api, threadId, path, preview]);

  return rows;
}
