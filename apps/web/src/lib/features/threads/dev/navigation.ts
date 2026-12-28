import { goto } from "$app/navigation";
import { ui } from "@canopy/contracts";
import { decode } from "#lib/shared/wire.ts";
import { threadViews } from "../thread-views.ts";
import { ThreadState } from "../thread-state.svelte.ts";
import { warmCacheHit, threadWarmingUsage } from "../warming.ts";

export { threadWarmingUsage };

/** Run from the dev console against the disposable seeded stack, without modifying the app's subscriptions. */
export async function probeThreadSnapshot(threadId: string, repeats = 20) {
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 100) throw new Error("Use 1–100 snapshots");
  const samples: { arrivalMs: number; handlerMs: number; bytes: number; turns: number; items: number }[] = [];

  for (let index = 0; index < repeats; index++) {
    const state = new ThreadState();
    const start = performance.now();
    const source = new EventSource(`/api/threads/${encodeURIComponent(threadId)}/events?incremental=1`);

    try {
      samples.push(
        await new Promise<(typeof samples)[number]>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Thread snapshot timed out")), 20_000);

          source.onerror = () => {
            clearTimeout(timer);
            reject(new Error("Thread snapshot connection failed"));
          };

          source.onmessage = (message) => {
            const arrived = performance.now();

            try {
              const update = decode(ui.ThreadUpdateSchema, JSON.parse(message.data));

              if (update.change.case !== "snapshot") return;
              state.apply(update);
              const handlerMs = performance.now() - arrived;
              clearTimeout(timer);
              resolve({
                arrivalMs: arrived - start,
                handlerMs,
                bytes: new TextEncoder().encode(message.data).byteLength,
                turns: state.turns.length,
                items: state.entries.length,
              });
            } catch (error) {
              clearTimeout(timer);
              reject(error);
            }
          };
        }),
      );
    } finally {
      source.close();
    }
  }

  return samples;
}

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

const visible = (node: HTMLElement) =>
  !node.closest("[inert]") && node.checkVisibility({ visibilityProperty: true, opacityProperty: true });

function hasVisibleArticle(timeline: HTMLElement) {
  const feed = timeline.querySelector<HTMLElement>("[data-probe-positioned]");
  const scroller = feed?.closest<HTMLElement>('[role="region"]');

  if (!feed || !scroller || !visible(feed)) return false;
  const box = scroller.getBoundingClientRect();
  const top = Math.max(0, box.top);
  const bottom = Math.min(innerHeight, box.bottom - parseFloat(getComputedStyle(scroller).scrollPaddingBottom));

  for (const article of feed.querySelectorAll<HTMLElement>(":scope > article")) {
    const row = article.getBoundingClientRect();

    if (row.height && row.bottom > top && row.top < bottom && visible(article)) return true;
  }

  return false;
}

/** Measure a seeded conversation. Two consecutive visible frames are a paint proxy, not a compositor timestamp. */
export async function probeThreadNavigation(path: string, via: "goto" | "sidebar" = "goto") {
  const target = new URL(path, location.href);
  const match = /^\/threads\/([^/]+)$/.exec(target.pathname);

  if (target.origin !== location.origin || !match?.[1] || location.pathname === target.pathname)
    throw new Error("Choose a different thread in this app");
  const id = decodeURIComponent(match[1]);
  const selector = `[data-probe-thread="${CSS.escape(id)}"]`;

  const link =
    via === "sidebar" ? document.querySelector<HTMLAnchorElement>(`a[data-thread-select="${CSS.escape(id)}"]`) : null;

  if (via === "sidebar" && (!link || link.href !== target.href || !visible(link)))
    throw new Error("The requested thread link must be visible in the sidebar");
  const snapshot = threadViews.peek(id)?.snapshot;
  const cacheCurrent = warmCacheHit(id, snapshot);
  const cache = threadWarmingUsage();
  let previous = await frame();
  const frameIntervalsMs: number[] = [];

  const record = (now: number) => {
    if (now > previous) frameIntervalsMs.push(now - previous);
    previous = now;
    request = requestAnimationFrame(record);
  };

  let request = requestAnimationFrame(record);
  const started = performance.now();

  try {
    if (link) link.click();
    else await goto(path);

    const times = await measureTarget(target.pathname, selector, started);

    return {
      retained: Boolean(snapshot),
      cacheCurrent,
      cache,
      ...times,
      frameIntervalsMs,
      nodes: document.querySelectorAll("*").length,
    };
  } finally {
    cancelAnimationFrame(request);
  }
}

async function measureTarget(path: string, selector: string, started: number) {
  let firstFeedFrameMs: number | undefined;
  let paintMs: number | undefined;
  let focusReadyMs: number | undefined;

  while (performance.now() - started < 20_000) {
    await frame();
    const timeline = document.querySelector<HTMLElement>(selector);

    if (!timeline || location.pathname !== path) {
      firstFeedFrameMs = undefined;
      continue;
    }

    if (focusReadyMs === undefined) {
      const composer = timeline.querySelector<HTMLElement>(
        '[data-composer] [data-composer-editor][contenteditable="true"]',
      );

      if (composer && visible(composer)) {
        composer.focus({ preventScroll: true });

        if (document.activeElement === composer) focusReadyMs = performance.now() - started;
      }
    }

    if (paintMs === undefined) {
      if (!hasVisibleArticle(timeline)) firstFeedFrameMs = undefined;
      else if (firstFeedFrameMs === undefined) firstFeedFrameMs = performance.now() - started;
      else paintMs = performance.now() - started;
    }

    // The editor can become editable after the history paints. Bound the wait for read-only conversations.
    if (paintMs !== undefined && (focusReadyMs !== undefined || performance.now() - started >= paintMs + 1000))
      return { firstFeedFrameMs, paintMs, focusReadyMs };
  }

  throw new Error("Target thread did not show a positioned conversation");
}
