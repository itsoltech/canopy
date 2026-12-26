import { useEffect, useState } from "react";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { ui } from "@canopy/contracts";
import { completedRequest, repeatable } from "@canopy/client-state/discovery/follow-up";
import { localDay, type RepeatPattern } from "@canopy/client-state/discovery/repeat-history";
import { repeatTopic } from "@canopy/client-state/discovery/repeat-topic";
import { useForegroundInterval } from "../../ui/interval";
import { useDevicePreferences } from "../settings/device-preferences";
import { useSettingsResource } from "../settings/resource";
import { observeRepeat, pruneRepeatHistory } from "./repeat-history";

interface Candidate {
  scope: string;
  thread: ui.Thread;
  turn: ui.Turn;
  answer: string;
  eligible: boolean;
  hasReplies: boolean;
}

/** A foreground thread contributes its actual request date, never the date it was opened. */
export function useRepeatSchedule({ scope, thread, turn, answer, eligible, hasReplies }: Candidate) {
  const { view, viewLoaded } = useDevicePreferences();
  const enabled = viewLoaded && view.repeatSuggestions;
  const [today, setToday] = useState(() => localDay(Date.now()));
  useForegroundInterval(() => setToday(localDay(Date.now())), 60_000, enabled);

  useEffect(() => {
    if (enabled) void pruneRepeatHistory(scope, today);
  }, [enabled, scope, today]);

  const { projectId, id: threadId } = thread;
  const time = turn.queuedAt ?? turn.startedAt ?? turn.completedAt;
  const at = time && timestampMs(time);

  const topic =
    enabled &&
    eligible &&
    !thread.nodeId &&
    !thread.scheduleId &&
    !thread.import &&
    !turn.scheduleId &&
    !turn.goalId &&
    !turn.error &&
    repeatable(turn) &&
    completedRequest(turn, answer)
      ? repeatTopic(turn.messageText)
      : undefined;

  const key = topic && JSON.stringify([scope, projectId, threadId, turn.id, at, topic, today]);
  const [match, setMatch] = useState<{ key: string; pattern: RepeatPattern }>();

  useEffect(() => {
    if (!key || !topic || !at) return;
    const controller = new AbortController();
    const { signal } = controller;
    void observeRepeat({ scope, projectId, threadId, at, topic }, signal).then((pattern) => {
      if (!signal.aborted && pattern) setMatch({ key, pattern });
    });

    return () => controller.abort();
  }, [key, scope, projectId, threadId, topic, at]);

  if (match && match.key !== key) setMatch(undefined);
  const pattern = key && match?.key === key && !hasReplies ? match.pattern : undefined;

  // Paused tasks still count. Never suggest a duplicate when the project lookup is inconclusive.
  const scheduled = useSettingsResource(
    `ListSchedules:project:${projectId}`,
    (api, signal) => api.listSchedules({ projectId }, { signal }),
    Boolean(pattern),
  );

  const duplicate = !!(pattern && scheduled.data?.schedules.some((task) => repeatTopic(task.prompt) === topic));
  const checked = !!scheduled.data && !scheduled.loading && !scheduled.error && !duplicate;

  return { pattern: checked ? pattern : undefined, duplicate };
}
