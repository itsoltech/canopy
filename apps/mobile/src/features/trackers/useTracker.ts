import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameItems, retain } from "@canopy/domain/same-items";
import { useSession } from "../../state/session";
import { useOverview } from "../../state/overview";
import { useSharedQuery } from "../../state/queries";
import { toast } from "../../ui/Toast";
import { savedFilters, saveFilters } from "./tracker-filters";
import {
  defaults,
  homesFor,
  nextRead,
  readPages,
  type Filters,
  type Home,
  type Page,
  type Read,
  type Tracker,
} from "./tracker-data";

type Action = "load" | "refresh" | "more";

interface Result {
  read: Read;
  pages: Page[];
  updated: number;
  action?: Action;
}

function useResults(read: Read | undefined, active: boolean) {
  const [result, setResult] = useState<Result>();
  const [accounts, setAccounts] = useState<Page["sources"]>([]);
  const current = useRef<Result | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const run = useCallback(
    function start(action: Action, attempt = 0, sources: string[] = []) {
      if (!read || !active) return;
      const previous = current.current?.read === read ? current.current : undefined;

      if (action === "more" && (!previous || previous.action)) return;
      controller.current?.abort();
      clearTimeout(timer.current);
      const request = new AbortController();
      controller.current = request;
      current.current = { read, pages: previous?.pages ?? [], updated: previous?.updated ?? 0, action };
      setResult(current.current);
      void readPages(
        read,
        request.signal,
        action === "refresh",
        action === "more" ? previous?.pages : undefined,
        sources,
      ).then((pages) => {
        if (request.signal.aborted) return;
        const updated = Date.now();
        current.current = { read, pages, updated };
        setResult(current.current);

        if (pages.length) setAccounts((previous) => accountOptions(read.filters, pages, previous));

        if (action === "more") return;
        const delay = nextRead(pages, attempt, updated);
        timer.current = setTimeout(() => start("load", delay < 120_000 ? attempt + 1 : 0), delay);
      });
    },
    [read, active],
  );

  useEffect(() => {
    if (!active || !read) return;
    const previous = current.current;

    if (previous?.read === read && !previous.action && Date.now() - previous.updated < 30_000) {
      const delay = nextRead(previous.pages, 0, Date.now());
      timer.current = setTimeout(() => run("load"), delay);
    } else run("load");

    return () => {
      controller.current?.abort();
      clearTimeout(timer.current);
    };
  }, [active, run, read]);

  return { result: result?.read === read ? result : undefined, accounts, run };
}

// Keep all account choices when a filter narrows the returned sources.
function accountOptions(filters: Filters, pages: Page[], previous: Page["sources"]) {
  if (previous.length && (filters.sourceId || filters.projectId || filters.provider)) return previous;

  return pages.flatMap((page) =>
    page.sources
      .filter((s) => s.account)
      .map((s) => ({ ...s, label: page.home.id ? s.label + " · " + page.home.label : s.label })),
  );
}

export function useTracker(kind: Tracker, device: string, paused: boolean) {
  const { client, active, online } = useSession();
  const { computers, projects } = useOverview();
  const [filters, setFilters] = useState<Filters>();
  const [query, setQuery] = useState("");
  useEffect(() => {
    let closed = false;
    void savedFilters(kind, device).then((f) => {
      if (!closed) setFilters(f);
    });

    return () => {
      closed = true;
    };
  }, [kind, device]);

  const capabilities = useSharedQuery(
    "GetClientCapabilities",
    (signal) => client!.api.getClientCapabilities({}, { signal }),
    !!client,
    30_000,
  );

  const methods = capabilities.data?.methods;

  const supported =
    kind === "Issues"
      ? methods?.includes("ListIssues")
      : methods?.includes("ListProjectPullRequests") && methods.includes("ResolveProjectPullRequest");

  const version = capabilities.data?.moduleListContractVersion ?? 0;

  const [stableHomes] = useState(() =>
    retain<Home[]>((a, b) =>
      sameItems(
        a,
        b,
        (x, y) =>
          x.id === y.id && x.via === y.via && x.label === y.label && x.version === y.version && x.problem === y.problem,
      ),
    ),
  );

  const homes = useMemo(
    () => stableHomes(homesFor(kind, filters ?? defaults, computers, projects, version)),
    [stableHomes, kind, filters, computers, projects, version],
  );

  const read = useMemo(
    () => (client && filters && supported ? { kind, filters, query, api: client.domains, homes } : undefined),
    [client, filters, query, kind, homes, supported],
  );

  const { result, accounts, run } = useResults(read, active && online && !paused);
  const pages = useMemo(() => result?.pages ?? [], [result?.pages]);

  function apply(next: Filters) {
    setFilters(next);
    void saveFilters(kind, device, next).catch(() => toast("Couldn’t save the filters. Choose them again next time."));
  }

  const problem = !online
    ? "Reconnect to your gateway. Canopy will load the list when you’re back online."
    : supported === false
      ? "Update Canopy on the paired computer."
      : !methods && capabilities.error
        ? "Couldn’t load the list. Check the connection and retry."
        : "";

  return {
    pages,
    filters,
    accounts,
    projects,
    apply,
    setQuery,
    query,
    version,
    problem,
    canRetry: online && supported !== false,
    loading: !result || !!result.action,
    updated: result?.updated ?? 0,
    refresh: () => {
      if (!supported) void capabilities.reload().catch(() => {});
      else run("refresh");
    },
    retry: (sources: string[]) => run("refresh", 0, sources),
    refreshing: result?.action === "refresh",
    more: () => run("more"),
    paging: result?.action === "more",
  };
}

export type Feed = ReturnType<typeof useTracker>;
