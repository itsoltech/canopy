import { useCallback } from "react";
import { useFocusEffect } from "expo-router";
import { useSession } from "../../state/session";
import type { github } from "@canopy/contracts";
import { invalidations } from "./invalidations";

const RETRY_INITIAL_MS = 2_000;
const RETRY_MAX_MS = 30_000;

export function usePullRequestWatch(id: string, changed: (update: github.PullRequestUpdate) => void) {
  const { client, queries, active, online } = useSession();
  useFocusEffect(
    useCallback(() => {
      if (!client || !active || !online) return;
      let controller: AbortController | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let stopped = false;
      let delay = RETRY_INITIAL_MS;
      const key = `PullRequestWatch:${id}`;
      let revision = queries.snapshot<string>(key).data ?? "";

      async function watch() {
        if (stopped) return;
        controller?.abort();
        controller = new AbortController();

        try {
          for await (const update of client!.api.watchPullRequest(
            { pullRequestId: id, visibility: "view", revision },
            { signal: controller.signal, timeoutMs: 0 },
          )) {
            delay = RETRY_INITIAL_MS;

            if (update.gap) invalidations.publish(id);
            else if (!revision || revision !== update.revision)
              for (const resource of update.invalidated) invalidations.publish(`${id}:${resource}`);
            revision = update.revision;
            queries.set(key, revision);
            changed(update);
          }
        } catch {
          /* The existing query retains the last verified snapshot while the home is offline. */
        }

        if (!stopped) {
          timer = setTimeout(() => void watch(), delay);
          delay = Math.min(RETRY_MAX_MS, delay * 2);
        }
      }

      void watch();

      return () => {
        stopped = true;
        clearTimeout(timer);
        controller?.abort();
      };
    }, [client, queries, active, online, id, changed]),
  );
}
