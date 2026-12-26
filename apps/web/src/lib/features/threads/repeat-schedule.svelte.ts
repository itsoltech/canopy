import { untrack } from "svelte";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { listSchedules } from "#lib/features/schedules/api.ts";
import { isFinished } from "#lib/features/schedules/schedules.ts";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import { clock } from "#lib/shared/clock.svelte.ts";
import {
  localDay,
  observeRepeat,
  pruneRepeatHistory,
  type RepeatObservation,
  type RepeatPattern,
} from "./repeat-history.ts";
import { repeatTopic } from "./repeat-topic.ts";

interface Observation extends RepeatObservation {
  turnId: string;
  hasReplies: boolean;
}

/** Only the currently open thread contributes a completed request. No history fetch or model call. */
export function useRepeatSchedule(read: (scope: string) => Observation | undefined) {
  const gateway = useGatewayCapabilities();
  const overview = useOverview();
  const settings = useSettings();

  const scope = $derived(
    settings.tipsEnabled &&
      gateway?.clientPreferencesScope === devicePreferences.viewScope &&
      devicePreferences.view.repeatSuggestions
      ? gateway?.clientPreferencesScope
      : undefined,
  );

  const today = $derived(scope ? localDay(clock.now) : undefined);

  $effect(() => {
    if (scope && today !== undefined) pruneRepeatHistory(scope, today);
  });

  const candidate = $derived(scope ? read(scope) : undefined);

  // An unrelated overview refresh must not launch another project query for the same completed turn.
  const key = $derived(
    candidate &&
      JSON.stringify([scope, candidate.projectId, candidate.threadId, candidate.turnId, today, candidate.hasReplies]),
  );

  let approved = $state.raw<{ key: string; pattern: RepeatPattern }>();

  $effect(() => {
    const id = key ?? "";
    const item = untrack(() => candidate);

    if (!id || !item) return;
    const controller = new AbortController();
    const { signal } = controller;
    let revision = 0;
    let unsubscribe: (() => void) | undefined;

    async function checkProject(pattern: RepeatPattern, { projectId, topic }: Observation) {
      const current = ++revision;
      approved = undefined;

      try {
        const tasks = await listSchedules({ projectId });

        if (signal.aborted || current !== revision) return;

        if (tasks.some((task) => !isFinished(task) && repeatTopic(task.prompt) === topic)) return;
        approved = { key: id, pattern };
      } catch {
        // A missing schedule list cannot rule out duplicates. Keep the usual single-turn actions.
      }
    }

    void observeRepeat(item, signal).then((pattern) => {
      if (!pattern || signal.aborted || item.hasReplies) return;
      unsubscribe = overview.subscribe(({ change }) => {
        if (change.case === "schedule" && change.value.projectId === item.projectId) void checkProject(pattern, item);
      });
      void checkProject(pattern, item);
    });

    return () => {
      controller.abort();
      unsubscribe?.();
      approved = undefined;
    };
  });

  return (turnId: string) =>
    candidate?.turnId === turnId && approved && approved.key === key ? approved.pattern : undefined;
}
