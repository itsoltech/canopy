import { flushSync } from "svelte";
import { defaultLimits, paletteView, type PaletteSection } from "./palette.ts";
import type { Command } from "./registry.ts";
import type { Searchable } from "./fuzzy.ts";
import type { SearchBatch, ThreadMatches } from "./thread-search.worker.ts";

interface Search {
  readonly threads: readonly Searchable[];
  readonly query: string;
  readonly limit: number | undefined;
}

function sameText(a: Searchable, b: Searchable | undefined) {
  return a.title === b?.title && a.keywords === b.keywords;
}

// Keep the worker's index in palette order. Send only changed slots and never clone command
// handlers, project images or the underlying thread objects across the worker boundary.
function batch(previous: readonly Searchable[], search: Search): SearchBatch {
  const { threads, query, limit } = search;
  const changes: SearchBatch["changes"][number][] = [];

  if (threads !== previous) {
    threads.forEach((thread, index) => {
      if (!sameText(thread, previous[index])) changes.push({ index, title: thread.title, keywords: thread.keywords });
    });
  }

  return { changes, size: threads.length, query, limit };
}

/** One search in flight. Faster typing replaces the queued request, including its index snapshot. */
function connect(
  read: () => Search | undefined,
  accept: (request: Search, hits: ThreadMatches) => void,
  fallback: () => void,
) {
  const worker = new Worker(new URL("./thread-search.worker.ts", import.meta.url), { type: "module" });
  let sent: readonly Searchable[] = [];
  let running: Search | undefined;
  let timer: ReturnType<typeof setTimeout>;

  function send(request: Search | undefined) {
    if (!request || running) return;

    try {
      worker.postMessage(batch(sent, request));
      running = request;
      sent = request.threads;
      timer = setTimeout(fallback, 2000);
    } catch {
      fallback();
    }
  }

  worker.onerror = worker.onmessageerror = fallback;
  worker.onmessage = ({ data }: MessageEvent<ThreadMatches>) => {
    clearTimeout(timer);
    const completed = running;
    running = undefined;
    const latest = read();

    if (completed && completed === latest) accept(completed, data);
    else send(latest);
  };

  $effect(() => send(read()));

  return () => {
    clearTimeout(timer);
    worker.terminate();
  };
}

export function paletteSearch(
  commands: () => readonly Command[] | undefined,
  query: () => string,
  nested: () => boolean,
  open: () => boolean,
) {
  let previous: readonly Searchable[] = [];
  let failed = $state(false);
  let response = $state.raw<{ request: Search; hits?: ThreadMatches }>();

  // Live activity may change a command's age without changing the search text or tie order.
  const threads = $derived.by(() => {
    const items = commands()?.filter((c) => c.thread) ?? [];

    if (items.length !== previous.length || items.some((item, i) => !sameText(item, previous[i])))
      previous = items.map(({ title, keywords }) => ({ title, keywords }));

    return previous;
  });

  const enabled = $derived(threads.length >= 512 && open() && !failed);

  const request = $derived(
    enabled && query().trim()
      ? { threads, query: query().trim(), limit: nested() ? undefined : defaultLimits.search.threads }
      : undefined,
  );

  const pending = $derived(request !== undefined && response?.request !== request);

  $effect(() => {
    if (!enabled) {
      response = undefined;

      return;
    }

    try {
      return connect(
        () => (pending ? request : undefined),
        (request, hits) => (response = { request, hits }),
        () => (failed = true),
      );
    } catch {
      failed = true;
    }
  });

  let last: PaletteSection[] = [];
  let lastNested = false;

  const sections = $derived.by(() => {
    const items = commands();

    if (!items || (pending && lastNested !== nested())) last = [];
    else if (open() && !pending) {
      lastNested = nested();
      last = paletteView(items, query(), { nested: nested(), threadMatches: request ? response?.hits : undefined });
    }

    return last;
  });

  return {
    get sections() {
      return sections;
    },
    get pending() {
      return pending;
    },
    // A user can press Enter before the worker replies. Resolve the current query locally
    // and mount its links before handling that key. Never act on the preceding results.
    finish() {
      const current = request;

      if (current && pending) flushSync(() => (response = { request: current }));
    },
  };
}
