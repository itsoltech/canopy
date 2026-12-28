import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { CreativePreview, CreativeSelection } from "@canopy/domain/creative-preview";
import type { TimelineView } from "@canopy/domain/timeline-view";
import type { FileApi } from "../files/file-ranges";
import { readPreview } from "./resources";
import { creativeVideoReader } from "./video";

export type Reader = Pick<FileApi, "readThreadFile">;

export type Position = {
  frame: number;
  selection?: CreativeSelection | undefined;
};

export type Cut = {
  preview: CreativePreview;
  uri: string;
  start: Position;
};

type Direction = "older" | "newer";

type Request = {
  view: TimelineView;
  direction?: Direction;
};

// Keep Expo's ambient types out of the platform-independent file readers.
async function openCreativeStream(
  api: Reader,
  threadId: string,
  path: string,
  preview: CreativePreview,
  signal: AbortSignal,
  onError: () => void,
) {
  const read = await creativeVideoReader(api, threadId, path, preview, signal);
  const { openMediaStream } = await import("../attachments/video-stream");
  signal.throwIfAborted();

  return openMediaStream(read, signal, onError);
}

function positionFor(
  next: CreativePreview,
  view: TimelineView,
  last: CreativePreview | undefined,
  at: Position,
): Position {
  const ratio = last?.composition === next.composition ? next.fps / last.fps : undefined;
  const frame = view.frame ?? (ratio ? Math.round(at.frame * ratio) : next.from);
  const position: Position = { frame: Math.max(next.from, Math.min(next.to - 1, frame)) };

  if (view.frame !== undefined) {
    if (view.end && position.frame === view.frame && view.end <= next.to)
      position.selection = { from: view.frame, to: view.end };
  } else if (at.selection && ratio) {
    const from = Math.max(next.from, Math.round(at.selection.from * ratio));
    const to = Math.min(next.to, Math.round(at.selection.to * ratio));

    // The same layer name in a later render may refer to a different element.
    if (from < to) position.selection = { from, to };
  }

  return position;
}

/** One live stream per open timeline. Keep the current cut playable while opening the next one. */
export function usePreview(api: Reader, threadId: string, command: TimelineView) {
  const [cut, setCut] = useState<Cut>();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [newer, setNewer] = useState<string>();
  const history = useRef(new Map<string, string>());
  const request = useRef<AbortController | null>(null);
  const stream = useRef<AbortController | null>(null);
  const active = useRef<Cut | undefined>(undefined);
  const failed = useRef<Request | undefined>(undefined);
  const position = useRef<Position>({ frame: 0 });

  const load = useCallback(
    async (next: Request) => {
      request.current?.abort();
      const controller = new AbortController();
      const { signal } = controller;
      request.current = controller;
      const { view, direction } = next;
      const current = active.current;
      const previous = current?.preview;
      const seek = !direction && view.frame !== undefined && !failed.current;

      try {
        const preview =
          seek && previous && previous.revision === view.revision
            ? previous
            : await readPreview(api, threadId, view, signal);

        signal.throwIfAborted();

        if (direction && previous?.composition !== preview.composition)
          throw new Error("The composition changed. Reload the latest version.");

        if (direction === "older" && history.current.has(preview.revision))
          throw new Error("The version history contains a loop. Generate a new preview.");

        const reuse = seek && current && preview.revision === current.preview.revision;

        const uri = reuse
          ? current.uri
          : (
              await openCreativeStream(api, threadId, view.path, preview, signal, () => {
                if (signal.aborted) return;
                failed.current = { view: { path: view.path, revision: preview.revision } };
                setError("The video stream stopped. Check the connection and retry.");
              })
            ).uri;

        signal.throwIfAborted();

        if (!reuse) {
          stream.current?.abort();
          stream.current = controller;

          if (direction === "older" && previous) history.current.set(preview.revision, previous.revision);
          else if (direction === "newer" && previous) history.current.delete(previous.revision);
          else if (previous?.revision !== preview.revision) history.current.clear();

          setNewer(history.current.get(preview.revision));
        }

        const start = positionFor(preview, view, previous, position.current);

        // A retiring stream may have failed while its replacement was loading.
        const outside = view.frame !== undefined && (start.frame !== view.frame || (view.end && !start.selection));
        setError(outside ? "The selection lies outside this render. Ask for a preview of these frames." : "");

        position.current = { ...start };
        active.current = { preview: reuse ? current.preview : preview, start, uri };
        failed.current = undefined;
        setCut(active.current);
      } catch {
        if (!signal.aborted) {
          controller.abort();
          failed.current = next;
          setError("Could not open this version. Check the preview files and retry.");
        }
      } finally {
        if (request.current === controller) request.current = null;
      }
    },
    [api, threadId],
  );

  const open = useCallback((request: Request) => startTransition(() => load(request)), [load, startTransition]);

  useEffect(
    () => () => {
      request.current?.abort();
      stream.current?.abort();
      active.current = undefined;
    },
    [open],
  );

  useEffect(() => {
    open({ view: command });
  }, [open, command]);

  const remember = useCallback((at: Position) => {
    position.current = at;
  }, []);

  function change(direction: Direction) {
    const revision = direction === "older" ? cut?.preview.previous : newer;

    if (revision) open({ view: { path: command.path, revision }, direction });
  }

  return {
    cut,
    pending,
    error,
    newer,
    remember,
    change,
    latest: () => open({ view: { path: command.path } }),
    retry: () => open(failed.current ?? { view: command }),
    reopen: () => {
      if (cut) open({ view: { path: command.path, revision: cut.preview.revision } });
    },
  };
}
