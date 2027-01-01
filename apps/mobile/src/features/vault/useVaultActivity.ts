import { useEffect, useMemo, useRef, useState } from "react";
import type { bots } from "@canopy/contracts";
import { useSession } from "../../state/session";

/** Older reads extend this view only. Never replace the current entries or grants with a page response. */
export function useVaultActivity(botId: string, first: bots.PersonalVault, locked: boolean) {
  const { client } = useSession();
  const source = useMemo(() => ({ botId, client, first }), [botId, client, first]);
  const initial = { source, items: first.activity, cursor: first.nextActivityCursor, loading: false, failed: false };
  const [page, setPage] = useState(initial);
  const pending = useRef<AbortController | null>(null);

  if (page.source !== source) setPage(initial);

  useEffect(() => {
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [source]);

  async function more() {
    if (!client || locked || page.loading || pending.current || !page.cursor) return;
    const request = new AbortController();
    pending.current = request;
    setPage({ ...page, loading: true, failed: false });

    try {
      const { activity, nextActivityCursor } = await client.api.getPersonalVault(
        { botId, activityCursor: page.cursor },
        { signal: request.signal },
      );

      if (request.signal.aborted) return;
      const ids = new Set(page.items.map((row) => row.id));
      const added = activity.filter((row) => !row.id || !ids.has(row.id));

      setPage({
        source,
        items: [...page.items, ...added],
        cursor: nextActivityCursor === page.cursor ? "" : nextActivityCursor,
        loading: false,
        failed: false,
      });
    } catch {
      if (!request.signal.aborted) setPage({ ...page, loading: false, failed: true });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  return { ...page, more };
}
