import { fromJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

type Listener = (change?: ui.ComposerDraftChange) => void;

const listeners = new Set<Listener>();

let revision = 0n;
let source: EventSource | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let retryMs = 2000;

function refresh() {
  clearTimeout(retry);
  source?.close();
  source = undefined;

  if (document.hidden || !listeners.size) return;

  source = new EventSource(`/api/drafts/events?after=${revision}`);
  source.onmessage = (event) => {
    const change = fromJsonString(ui.ComposerDraftChangeSchema, event.data);
    retryMs = 2000;

    if (change.revision === revision) return;
    revision = change.revision;

    for (const listener of listeners) listener(change);
  };

  source.onerror = () => {
    source?.close();
    source = undefined;
    retry = setTimeout(refresh, retryMs);
    retryMs = Math.min(60_000, retryMs * 2);
  };
}

function foreground() {
  if (!document.hidden) for (const listener of listeners) listener();
  refresh();
}

/** One foreground stream shared by composer tabs and sidebar markers. */
export function subscribeDraftChanges(listener: Listener) {
  listeners.add(listener);

  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", foreground);
    refresh();
  }

  return () => {
    listeners.delete(listener);

    if (!listeners.size) {
      source?.close();
      clearTimeout(retry);
      source = undefined;
      document.removeEventListener("visibilitychange", foreground);
    }
  };
}
