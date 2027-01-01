import { useMemo, useState } from "react";
import { View } from "react-native";
import { createSettingsViewState } from "./SettingsScroll";
import { useLocalSearchParams } from "expo-router";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Button, EmptyState, Notice, Sheet } from "../../ui/components";
import { SettingsGroup, SettingsGroupHeader } from "./SettingsGroup";
import { Segmented } from "../../ui/Segmented";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ScheduleTaskRow } from "./ScheduleTaskRow";
import { ResourceState, confirmAction, useSettingsResource } from "./resource";
import { ScheduleEditor } from "./ScheduleEditor";
import { scheduledMessage, scheduleThreadAvailable, type ScheduleStart } from "./schedule-form";
import { dismissDiscoveryGuide, useDiscoveryInput, useGuide, type ScheduleInput } from "../explore/actions";
import { useAppearance } from "../../state/appearance";
import { useSession } from "../../state/session";
import { useOverview } from "../../state/overview";
import { useOverviewThreads } from "../../state/overview-threads";
import { visibleInThreadList } from "@canopy/client-state/sidebar-threads";
import { useDevicePreferences } from "./device-preferences";
import { splitId } from "@canopy/domain/computers";
import { awayReason, formatPresenceTime } from "@canopy/domain/computer-presence";

const useScheduleTab = createSettingsViewState("upcoming");

export function ScheduleSettings() {
  const { threadId, discovery, section } = useLocalSearchParams<{
    threadId?: string;
    discovery?: string;
    section?: string;
  }>();

  const { session } = useSession();
  const input = useDiscoveryInput("schedule");

  return (
    <ScheduleList
      key={JSON.stringify([session?.deviceId, session?.fingerprint, threadId, discovery])}
      threadId={threadId}
      input={input}
      expired={section === "schedules" && !!discovery && !input}
    />
  );
}

function useScheduleThreads(threadId?: string) {
  const threads = useOverviewThreads();
  const { includeAutoresearch } = useDevicePreferences().view;
  const { computers, loaded } = useOverview();
  const byId = useMemo(() => new Map(threads.map((thread) => [thread.id, thread])), [threads]);

  function reason(schedule: ui.Schedule) {
    if (byId.get(schedule.threadId)?.worktree?.removedAt)
      return "This worktree was removed. Continue in a new worktree.";

    const node = splitId(schedule.id).node;

    return node
      ? awayReason(
          computers.find((computer) => computer.nodeId.startsWith(node)),
          formatPresenceTime,
        )
      : undefined;
  }

  const empty =
    loaded && !threads.some((t) => scheduleThreadAvailable(t) && visibleInThreadList(t, includeAutoresearch));

  return { reason, empty, thread: threadId ? byId.get(threadId) : undefined };
}

type Props = { threadId?: string; input?: ScheduleInput; expired: boolean };

function useScheduleList({ threadId, input, expired }: Props) {
  const resource = useSettingsResource(`ListSchedules:${threadId ?? ""}`, (api, signal) =>
    api.listSchedules({ threadId, includeFinished: true }, { signal }),
  );

  const { reason, empty, thread } = useScheduleThreads(threadId);
  const { active: guided } = useGuide();
  const [tab, setTab] = useScheduleTab();
  const [pending, setPending] = useState(input?.editId ?? input?.duplicateId);
  const [editing, setEditing] = useState<ScheduleStart | undefined>(input && !pending ? { input } : undefined);
  const [problem, setProblem] = useState(expired ? "This draft expired. Go back and open it again." : "");
  const [confirmation, setConfirmation] = useState("");

  // Capture the original revision once. Refreshes must not overwrite edits or reopen a dismissed sheet.
  if (pending && resource.data && !resource.loading && !resource.error) {
    setPending(undefined);
    const schedule = resource.data.schedules.find((s) => s.id === pending);
    const unavailable = schedule && reason(schedule);

    if (!schedule) setProblem("This task is no longer available. Choose another task.");
    else if (unavailable) setProblem(unavailable);
    else if (input?.editId && isFinished(schedule))
      setProblem("This task has ended. Duplicate it to schedule it again.");
    else setEditing(input?.editId ? { schedule } : { template: schedule });
  }

  function edit(next?: ScheduleStart) {
    if (guided && editing?.input) dismissDiscoveryGuide();
    setPending(undefined);
    setProblem("");
    setConfirmation("");
    setEditing(next);
  }

  function saved(schedule?: ui.Schedule) {
    edit();
    setTab("upcoming");

    if (schedule && editing?.input) setConfirmation(scheduledMessage(schedule));
  }

  return { resource, reason, empty, thread, tab, setTab, editing, edit, problem, confirmation, saved };
}

function ScheduleList(props: Props) {
  const { threadId } = props;
  const { tipsEnabled } = useAppearance();

  const { resource, reason, empty, thread, tab, setTab, editing, edit, problem, confirmation, saved } =
    useScheduleList(props);

  const schedules = resource.data?.schedules ?? [];
  const upcoming = schedules.filter((s) => !isFinished(s)).sort((a, b) => nextRun(a) - nextRun(b));

  const finished = schedules.filter(isFinished).sort((a, b) => created(b) - created(a));
  const input = editing?.input;
  const edited = editing?.schedule;

  const changed =
    !!edited && !!resource.data && !schedules.some((s) => s.id === edited.id && s.version === edited.version);

  const projectId = input?.newThread?.projectId || input?.projectId;

  const duplicate =
    !!input?.prompt &&
    upcoming.some(
      (s) =>
        s.status === "active" &&
        s.prompt.trim() === input.prompt?.trim() &&
        (!projectId || s.projectId === projectId) &&
        (!input.threadId || s.threadId === input.threadId),
    );

  const rows = resource.initialLoading
    ? [create(ui.ScheduleSchema, { name: " ", status: "active" })]
    : tab === "upcoming"
      ? upcoming
      : finished;

  return (
    <>
      <ResourceState resource={resource} gap={12}>
        <SettingsGroupHeader
          title="Scheduled tasks"
          description={threadId ? thread?.title || "Tasks for this thread" : undefined}
          actions={<Button size="sm" icon="plus" variant="primary" title="New task" onPress={() => edit({})} />}
        />
        {problem ? <Notice error>{problem}</Notice> : null}
        {confirmation ? <Notice>{confirmation}</Notice> : null}
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "upcoming", label: `Upcoming ${upcoming.length}` },
            { value: "finished", label: `Finished ${finished.length}` },
          ]}
        />
        {resource.data && !rows.length && (
          <EmptyState
            icon="clock"
            title={tab === "upcoming" ? "Nothing scheduled" : "No finished tasks"}
            description={
              !tipsEnabled
                ? undefined
                : tab === "upcoming"
                  ? "Send a message to an agent once or on repeat."
                  : "Completed and cancelled tasks appear here."
            }
          />
        )}
        {!!rows.length && (
          <SettingsGroup>
            {rows.map((s) => (
              <ScheduleTaskRow
                key={s.id}
                schedule={s}
                reason={reason(s)}
                onDuplicate={() => edit({ template: s })}
                renderActions={(close) => (
                  <ScheduleActions
                    schedule={s}
                    resource={resource}
                    disabled={Boolean(reason(s))}
                    onChanged={() => {
                      close();
                      edit();
                    }}
                    onEdit={() => {
                      close();
                      edit({ schedule: s });
                    }}
                    onDuplicate={() => {
                      close();
                      edit({ template: s });
                    }}
                  />
                )}
              />
            ))}
          </SettingsGroup>
        )}
      </ResourceState>
      <Sheet
        title={
          editing?.schedule ? "Edit scheduled task" : editing?.template ? "Duplicate scheduled task" : "Schedule a task"
        }
        visible={!!editing}
        onClose={() => edit()}
      >
        {editing && (
          <ScheduleEditor
            {...editing}
            defaultThreadId={threadId}
            newThreadByDefault={empty}
            changed={changed}
            reload={resource.reload}
            duplicate={duplicate}
            onSaved={saved}
          />
        )}
      </Sheet>
    </>
  );
}

const created = (s: ui.Schedule) => (s.createdAt ? timestampDate(s.createdAt).getTime() : 0);
const isFinished = (s: ui.Schedule) => s.status === "completed" || s.status === "cancelled";
const nextRun = (s: ui.Schedule) => (s.nextRunAt ? timestampDate(s.nextRunAt).getTime() : Number.MAX_SAFE_INTEGER);

function ScheduleActions({
  schedule,
  resource,
  disabled,
  onEdit,
  onDuplicate,
  onChanged,
}: {
  schedule: ui.Schedule;
  resource: ReturnType<typeof useSettingsResource<ui.ListSchedulesResponse>>;
  disabled: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onChanged: () => void;
}) {
  async function change(status: string) {
    const result = await resource.run((api) => api.setScheduleStatus({ scheduleId: schedule.id, status }));

    if (result) onChanged();
  }

  const live = ["active", "paused"].includes(schedule.status);

  return (
    <View style={{ gap: 8 }}>
      {resource.error && <Notice error>{resource.error}</Notice>}
      {live && <Button reserveTouchTarget title="Edit schedule" disabled={disabled} onPress={onEdit} />}
      <Button reserveTouchTarget title="Duplicate schedule" disabled={disabled} onPress={onDuplicate} />
      {live && (
        <Button
          reserveTouchTarget
          title={schedule.status === "paused" ? "Resume schedule" : "Pause schedule"}
          busy={resource.busy}
          disabled={disabled}
          onPress={() => void change(schedule.status === "paused" ? "active" : "paused")}
        />
      )}
      {live && (
        <Button
          reserveTouchTarget
          variant="danger"
          title="Cancel schedule"
          busy={resource.busy}
          disabled={disabled}
          onPress={() =>
            confirmAction(
              "Cancel schedule",
              "This stops future messages. Its run history stays.",
              () => void change("cancelled"),
            )
          }
        />
      )}
    </View>
  );
}
