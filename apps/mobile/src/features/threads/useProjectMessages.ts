import { useEffect, useMemo, useState } from "react";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useOverviewEvents } from "../../state/overview-bus";
import { useSettingsResource } from "../settings/resource";
import { useDevicePreferences } from "../settings/device-preferences";

export function useProjectSearchSupport(enabled = true) {
  const capabilities = useSettingsResource(
    "GetClientCapabilities",
    (api, signal) => api.getClientCapabilities({}, { signal }),
    enabled,
  );

  return {
    supported: enabled && capabilities.data?.methods.includes("SearchProjectMessages"),
    loading: capabilities.initialLoading,
    retry: capabilities.reload,
  };
}

interface Page {
  matches: ui.ProjectMessageMatch[];
  token: string;
}

const firstPage: Page = { matches: [], token: "" };

/** A page belongs to one pairing, project, phrase and set of filters. Never reuse a cursor across them. */
export function useProjectMessages(projectId: string, value: string, includeArchived: boolean) {
  const { client } = useSession();
  const { includeAutoresearch } = useDevicePreferences().view;
  const query = value.trim().normalize();
  const tooLong = query.length > 256 && Array.from(query).length > 256;
  const api = client?.domains.threads;
  const [deletions, setDeletions] = useState(0);

  useOverviewEvents(({ change }) => {
    if (
      change.case === "thread" &&
      change.value.deletedAt &&
      (!change.value.projectId || change.value.projectId === projectId)
    )
      setDeletions((count) => count + 1);
  });

  const scope = useMemo(
    () =>
      api && projectId && query && !tooLong
        ? { api, projectId, query, includeArchived, includeAutoresearch, deletions }
        : undefined,
    [api, projectId, query, includeArchived, includeAutoresearch, deletions, tooLong],
  );

  const [request, setRequest] = useState({ scope, page: firstPage });
  const [response, setResponse] = useState<{ request: typeof request; page: Page; failed: boolean }>();

  if (request.scope !== scope) {
    setRequest({ scope, page: firstPage });
    setResponse(undefined);
  }

  useEffect(() => {
    if (!request.scope) return;
    const { api, projectId, query, includeArchived, includeAutoresearch } = request.scope;
    const { page } = request;
    const controller = new AbortController();
    const { signal } = controller;

    async function read() {
      try {
        const result = await api.searchProjectMessages(
          { projectId, query, includeArchived, includeAutoresearch, pageToken: page.token },
          { signal, timeoutMs: 15_000 },
        );

        if (signal.aborted) return;
        const matches = [...page.matches, ...result.matches];
        setResponse({ request, page: { matches, token: result.nextPageToken }, failed: false });
      } catch {
        if (!signal.aborted) setResponse({ request, page, failed: true });
      }
    }

    const timer = setTimeout(() => void read(), page === firstPage ? 300 : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);

  const result = response?.request === request ? response : undefined;
  const page = result?.page ?? request.page;

  return {
    scope,
    tooLong,
    matches: page.matches,
    loading: !!scope && !result,
    failed: !!result?.failed,
    more: !!page.token,
    load: () => setRequest({ scope, page }),
  };
}
