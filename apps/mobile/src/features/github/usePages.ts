import { useEffect, useRef, useState } from "react";
import type { github } from "@canopy/contracts";
import { invalidations } from "./invalidations";
import { useSession } from "../../state/session";

interface SavedPages<T> {
  pages: T[];
  index: number;
}

function usePageInvalidations(
  id: string,
  resource: string,
  secondaryId: string,
  active: boolean,
  onRefresh: (refresh: boolean) => void,
) {
  const activeRef = useRef(active);
  const pending = useRef<{ refresh: boolean } | undefined>(undefined);
  const latest = useRef<(refresh?: boolean) => void>(() => {});

  activeRef.current = active;
  latest.current = (refresh = true) => {
    if (!activeRef.current) {
      pending.current = { refresh: Boolean(pending.current?.refresh || refresh) };

      return;
    }

    pending.current = undefined;
    onRefresh(refresh);
  };

  useEffect(() => {
    if (!active || !pending.current) return;
    const { refresh } = pending.current;
    pending.current = undefined;
    latest.current(refresh);
  }, [active]);

  useEffect(() => (id ? invalidations.subscribe(id, () => latest.current()) : undefined), [id]);
  useEffect(
    () => (id && resource ? invalidations.subscribe(`${id}:${resource}`, () => latest.current(false)) : undefined),
    [id, resource],
  );
  useEffect(
    () =>
      secondaryId && secondaryId !== `${id}:${resource}`
        ? invalidations.subscribe(secondaryId, () => latest.current(false))
        : undefined,
    [secondaryId, id, resource],
  );
}

const PAGE_ERROR = "Could not load this page. Refresh the pull request, then retry.";

function pageRange(pagesLength: number, index: number, next: boolean, reset: boolean, retainOnInvalidation: boolean) {
  const first = reset && !retainOnInvalidation ? 0 : next ? index + 1 : index;

  return { first, last: reset && !retainOnInvalidation ? Math.max(0, pagesLength - 1) : first };
}

export function usePages<T extends { page?: github.PullRequestPageInfo }>(
  load: (cursor: string, refresh: boolean, signal?: AbortSignal) => Promise<T>,
  id = "",
  secondaryId = "",
  retainOnInvalidation = false,
  cacheKey = "",
  active = true,
  revalidate = false,
) {
  const { queries } = useSession();
  const key = `PullRequestPages:${id}:${cacheKey}`;
  const saved = cacheKey ? queries.snapshot<SavedPages<T>>(key).data : undefined;
  const [pages, setPages] = useState<T[]>(saved?.pages ?? []);
  const [index, setIndex] = useState(saved?.index ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const loading = useRef(false);
  const controllerRef = useRef<AbortController | undefined>(undefined);
  const resource = cacheKey.split(":")[0] ?? "";

  usePageInvalidations(id, resource, secondaryId, active, (refresh) => {
    controllerRef.current?.abort();
    generation.current++;
    loading.current = false;
    void read(false, refresh, true);
  });

  useEffect(() => {
    const version = ++generation.current;
    controllerRef.current?.abort();
    const cached = cacheKey ? queries.snapshot<SavedPages<T>>(key).data : undefined;
    const previous = cached?.pages ?? [];
    const at = cached?.index ?? 0;
    setPages(previous);
    setIndex(at);
    setError("");

    const cleanup = () => {
      generation.current++;
      controllerRef.current?.abort();
      loading.current = false;
    };

    // Reuse cached pages immediately on mount; invalidations refresh when changes arrive.
    if (previous[at] && !revalidate) {
      setBusy(false);
      loading.current = false;

      return cleanup;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    loading.current = true;
    void load(at ? (previous[at - 1]?.page?.nextCursor ?? "") : "", false, controller.signal)
      .then((value) => {
        if (generation.current !== version) return;
        const next = [...previous.slice(0, at), value, ...previous.slice(at + 1)];
        setPages(next);

        if (cacheKey) queries.set(key, { pages: next, index: at });
      })
      .catch(() => {
        if (generation.current === version && !controller.signal.aborted) setError(PAGE_ERROR);
      })
      .finally(() => {
        if (generation.current === version) {
          setBusy(false);
          loading.current = false;
        }
      });

    return cleanup;
  }, [load, queries, key, cacheKey, revalidate]);

  async function read(next = false, refresh = false, reset = false, positionIndex = index) {
    if (loading.current) return;
    const version = generation.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    loading.current = true;
    setBusy(true);
    setError("");

    try {
      const cursor = (next ? pages[positionIndex] : pages[positionIndex - 1])?.page?.nextCursor ?? "";
      let updated = [...pages];
      const { first, last } = pageRange(pages.length, positionIndex, next, reset, retainOnInvalidation);

      for (let at = first; at <= last; at++) {
        const position =
          at === first && !(reset && !retainOnInvalidation)
            ? cursor
            : at
              ? (updated[at - 1]?.page?.nextCursor ?? "")
              : "";

        const value = await load(position, refresh, controller.signal);

        if (version !== generation.current) return;
        updated = [...updated.slice(0, at), value, ...updated.slice(at + 1)];
        setPages(updated);

        if (cacheKey) queries.set(key, { pages: updated, index: next ? positionIndex + 1 : positionIndex });

        if (!value.page?.nextCursor) break;
      }

      if (next) setIndex(positionIndex + 1);
    } catch {
      if (version === generation.current && !controller.signal.aborted) setError(PAGE_ERROR);
    } finally {
      if (version === generation.current) {
        setBusy(false);
        loading.current = false;
      }
    }
  }

  return {
    pages,
    index,
    current: pages[index],
    busy,
    error,
    read,
    previous: index
      ? () => {
          setIndex(index - 1);

          if (revalidate) void read(false, false, false, index - 1);

          if (cacheKey) queries.set(key, { pages, index: index - 1 });
        }
      : undefined,
  };
}
