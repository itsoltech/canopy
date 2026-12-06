import { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useSharedQuery } from "../../state/queries";
import { useAppActive } from "../../ui/active";
import { useQueryRefresh } from "../../state/query-refresh";

export function useThreadPanel(threadId: string, enabled: boolean) {
  const { client, online, queries } = useSession();
  const active = useAppActive();
  const watching = enabled && !!client && online && active;
  const key = `GetThreadPanel:${threadId}`;
  // OverviewInvalidation refreshes GetThreadPanel on computer, worker, schedule, connector and environment events.
  const read = useSharedQuery(key, (signal) => client!.api.getThreadPanel({ threadId }, { signal }), watching, 30_000);
  useQueryRefresh(key, 30_000, watching);

  return {
    ...read,
    grant: async (account: ui.ThreadConnector, granted: boolean) => {
      const panel = await client!.api.setThreadConnectorGrant({
        threadId,
        accountId: account.accountId,
        granted,
        expectedRevision: account.revision,
        projectScope: true,
      });

      queries.set(key, panel);
    },
  };
}
