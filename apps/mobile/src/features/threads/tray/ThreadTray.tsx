import { BrowserRequestHost } from "../../preview/BrowserRequest";
import { useMemo } from "react";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { showsGoal } from "@canopy/domain/goals";
import { usageBillingNotice, usageWarningWindows } from "@canopy/domain/provider-usage";
import { shownTaskList } from "@canopy/domain/task-list";
import { useAppearance } from "../../../state/appearance";
import { useTimeLabel } from "../../../ui/time";
import { useDevicePreferences } from "../../settings/device-preferences";
import { useOpenSettingsSection } from "../../settings/navigation";
import { QuestionPanel } from "../questions/QuestionPanel";
import type { ThreadState } from "../ThreadScreen";
import { ComposerTray } from "./ComposerTray";
import { GoalPanel } from "./GoalPanel";
import { useQueuePanel } from "./QueuePanel";
import { useSubagentsPanel } from "./SubagentsPanel";
import { TasksPanel } from "./TasksPanel";
import { UsageWarning } from "./UsageWarning";

/**
 * The thread's tray in web order: goal, tasks, subagents, queue, usage and questions.
 */
export function ThreadTray({ state }: { state: ThreadState }) {
  const settings = useAppearance();
  const device = useDevicePreferences();
  const openSettings = useOpenSettingsSection();
  const { thread, snapshot, queue, requests } = state;
  const { usage, instance } = state.settings;
  const subagents = useSubagentsPanel(state.activeSubagents);
  const minute = useTimeLabel((now) => String(Math.floor(now / 60_000)), Boolean(usage?.windows.length));
  const now = Number(minute) * 60_000;

  const goal = showsGoal(snapshot?.goal, device.viewLoaded ? device.view.dismissedGoalIds : undefined)
    ? snapshot.goal
    : undefined;

  const tasks = useMemo(
    () =>
      snapshot
        ? shownTaskList(
            snapshot.items.flatMap(({ item, turnId, inherited }) => (item ? [{ item, turnId, inherited }] : [])),
            snapshot.turns,
            snapshot.thread?.policyPausedTurnId,
          )
        : undefined,
    [snapshot],
  );

  const disabled = state.home.away || state.stream.connection !== "live";

  const delivery =
    settings.user?.composer?.runningDelivery === ui.MessageDelivery.QUEUE
      ? ui.MessageDelivery.QUEUE
      : ui.MessageDelivery.STEER;

  const queued = useQueuePanel({
    queue,
    disabled,
    delivery,
    onDelivery:
      thread?.sandboxProfile || !state.settings.canSteer || thread?.pendingProviderSelection
        ? undefined
        : (runningDelivery) =>
            void settings.update({ composer: create(ui.ComposerSettingsSchema, { runningDelivery }) }),
    onEdit: state.setEditing,
  });

  if (!thread || thread.worktree?.removedAt || thread.import?.mode === "history") return null;

  const windows = usageWarningWindows(usage, now);
  const billing = usageBillingNotice(usage, now);

  const recoveryQueued = Boolean(
    snapshot?.turns.some(
      (turn) => !turn.inherited && !turn.withdrawn && turn.trigger === "recovery" && turn.status === "queued",
    ),
  );

  const showUsage = Boolean(windows.length || billing || recoveryQueued);

  const hasPanels = Boolean(
    tasks || state.activeSubagents.length || queue.rows.length || showUsage || requests.requests.length,
  );

  return (
    <BrowserRequestHost key={thread.id}>
      <ComposerTray
        hasPanels={hasPanels}
        pinned={
          goal ? (
            <GoalPanel goal={goal} thread={thread} disabled={disabled} onDismiss={() => device.dismissGoal(goal.id)} />
          ) : null
        }
      >
        {tasks ? <TasksPanel tasks={tasks} /> : null}
        {subagents.panel}
        {queued.panel}
        {showUsage && (
          <UsageWarning
            windows={windows}
            billing={billing}
            recoveryQueued={recoveryQueued}
            now={now}
            onViewUsage={() =>
              openSettings("providers", {
                worker: thread.workerId,
                ...(instance && { instance: `${instance.provider}:${instance.profileId || "native"}` }),
              })
            }
          />
        )}
        <QuestionPanel
          threadId={thread?.id}
          modelSelection={state.settings.modelSelection}
          requests={requests}
          items={snapshot?.items}
          disabled={disabled}
        />
      </ComposerTray>
      {queued.menu}
      {subagents.menu}
    </BrowserRequestHost>
  );
}
