import { useEffect, useState } from "react";
import type { CreativeLayer, CreativePreview } from "@canopy/domain/creative-preview";
import type { Reader } from "./usePreview";
import { readLayers } from "./resources";

interface Rows {
  layers: CreativeLayer[];
  count: number;
  loading: boolean;
  failed: boolean;
}

/** Only append while streaming. Publish the visible count immediately, then coalesce background updates. */
export function useLayers(api: Reader, threadId: string, path: string, preview: CreativePreview) {
  const [rows, setRows] = useState<Rows>({
    layers: [],
    count: 0,
    loading: preview.layers === "detected",
    failed: false,
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const layers: CreativeLayer[] = [];
    let paint: ReturnType<typeof setTimeout> | undefined;
    let visible = false;

    function publish(loading: boolean, failed = false) {
      if (paint !== undefined) clearTimeout(paint);
      paint = undefined;

      if (!signal.aborted) setRows({ layers, count: layers.length, loading, failed });
    }

    void readLayers(api, threadId, path, preview, signal, (batch) => {
      for (const layer of batch) {
        if (layer.from < preview.to && layer.from + layer.durationInFrames > preview.from) layers.push(layer);
      }

      if (!visible && layers.length) {
        visible = true;
        publish(true);
      } else if (visible) paint ??= setTimeout(() => publish(true), 200);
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
