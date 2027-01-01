import { useContext, useLayoutEffect, useRef, useState } from "react";
import { useIsFocused } from "expo-router";
import { StyleSheet, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { Button, Field, Notice, Segmented } from "../../ui/components";
import { OverlayParent, overlayShown } from "../../ui/overlay-stack";
import { SettingChoice } from "./SettingsGroup";
import { useSettingsAction } from "./resource";
import { ScheduleDate } from "./ScheduleDate";
import { ScheduleRecurrence } from "./ScheduleRecurrence";
import { permissionLabel } from "../threads/permissions";
import { useComputerHome } from "../computers/presence";
import { projectAwayReason } from "@canopy/client-state/linked-snapshot";
import { splitId } from "@canopy/domain/computers";
import { useScheduleHistory } from "./SchedulePattern";
import { modelDisplayName } from "@canopy/domain/model-name";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { useGuide } from "../explore/actions";
import {
  scheduleForm,
  scheduleProblem,
  scheduleRequest,
  scheduleThreadAvailable,
  type ScheduleForm,
  type ScheduleStart,
} from "./schedule-form";
import { ScheduleTarget, useScheduleSandbox } from "./ScheduleTarget";

interface Props extends ScheduleStart {
  reload: () => Promise<void>;
  onSaved: (result?: ui.Schedule) => void;
  duplicate: boolean;
  changed: boolean;
}

function useSaveSchedule(props: Props, form: ScheduleForm, blocked: boolean) {
  const { input, schedule, onSaved, reload } = props;
  const [submitted, setSubmitted] = useState<ScheduleForm>();
  const [problem, setProblem] = useState("");

  const action = useSettingsAction(
    { reload, error: "" },
    "Canopy couldn’t confirm the save. Check Scheduled tasks before trying again.",
  );

  const current = useRef<{ form: ScheduleForm; blocked: boolean } | undefined>(undefined);
  const { active } = useSession();
  const focused = useIsFocused();
  const overlay = useContext(OverlayParent);

  // Closing the sheet, changing gateway or changing the destination cancels a pending access check.
  useLayoutEffect(() => {
    current.current = { form, blocked: blocked || !active || !focused };

    return () => {
      current.current = undefined;
    };
  }, [form, blocked, active, focused]);

  async function save() {
    const intent = current.current;

    if (!intent || intent.form !== form || intent.blocked || !overlayShown(overlay)) return;
    setSubmitted(form);

    if (form.kind === "once" && Date.parse(form.date) < Date.now() - 60_000) {
      setProblem("The run time has passed. Choose a future date and time.");

      return;
    }

    if (form.kind === "recurring" && form.until && Date.parse(form.until) <= Date.now()) {
      setProblem("The end date has passed. Choose a future date.");

      return;
    }

    const configuration = scheduleRequest(form);
    setProblem("");

    const result = await action.run(async (api) => {
      if (input?.check) {
        const failed = await input
          .check()
          .catch(() => "Canopy couldn’t check access. Check the connection and try again.");

        if (current.current !== intent || !overlayShown(overlay)) return;

        if (failed !== undefined) {
          setProblem(failed || "Check account access and try again.");

          return;
        }
      }

      return schedule
        ? api.updateSchedule({ scheduleId: schedule.id, expectedVersion: schedule.version, configuration })
        : api.createSchedule(configuration);
    });

    if (result && current.current?.form === form) onSaved(result.schedule);
  }

  return { save, busy: action.busy, error: submitted === form ? problem || action.error : "" };
}

function useScheduleAvailability({ schedule, template, input, changed }: Props, draft: ui.CreateScheduleRequest) {
  const overview = useOverview();
  const home = useComputerHome(schedule ? splitId(schedule.id).node : undefined);
  const project = overview.projects.find((row) => row.id === draft.newThread?.projectId);
  const sandbox = useScheduleSandbox(draft, project, schedule, template);
  const threadHome = useComputerHome(splitId(draft.threadId).node);

  const workspace =
    draft.newThread?.placement === "specific"
      ? project?.workspaces.find((row) => row.id === draft.newThread?.workspaceId)
      : undefined;

  const workspaceHome = useComputerHome(splitId(workspace?.workerId ?? "").node);
  const worker = overview.workers.find((w) => w.id === workspace?.workerId);
  const thread = useOverviewThread(draft.target === "thread" ? draft.threadId : undefined);

  const away =
    draft.target === "thread"
      ? threadHome.reason
      : workspaceHome.reason || (project && projectAwayReason(project, overview.workers, overview.computers));

  const missingPlan =
    input?.check &&
    (!input.newThread ||
      !project ||
      project.archivedAt ||
      !worker ||
      worker.revokedAt ||
      input.newThread.permissionMode !== PermissionMode.ASK);

  const missingThread =
    draft.target === "thread" && draft.threadId && overview.loaded && (!thread || !scheduleThreadAvailable(thread));

  const unavailable =
    (changed && "This task changed. Close the editor and reopen the task to see its latest settings.") ||
    home.reason ||
    away ||
    (thread?.worktree?.removedAt && "This worktree was removed. Choose another thread.") ||
    (missingThread &&
      (schedule?.target === "thread"
        ? "The original thread is unavailable. Start a new thread each run or duplicate this task."
        : "This thread is unavailable. Choose another thread.")) ||
    (missingPlan && "This plan is unavailable. Go back and check the project and agent.");

  return { project, worker, sandbox, unavailable };
}

export function ScheduleEditor(props: Props) {
  const { schedule, template, input } = props;
  const { active: guided } = useGuide();
  const [form, setForm] = useState(() => scheduleForm(props));
  const { draft, kind, date, cron, until, limit } = form;
  const history = useScheduleHistory();

  const change = (patch: Partial<ui.CreateScheduleRequest>) =>
    setForm((value) => ({ ...value, draft: create(ui.CreateScheduleRequestSchema, { ...value.draft, ...patch }) }));

  const { project, worker, sandbox, unavailable } = useScheduleAvailability(props, draft);
  const completed = schedule?.runs ?? 0;
  const problem = scheduleProblem(form, completed);
  const blocked = Boolean(unavailable || sandbox?.blocked || problem);
  const { busy, error, save } = useSaveSchedule(props, form, blocked);
  const title = schedule ? "Save changes" : template ? "Duplicate task" : "Schedule";

  return (
    <>
      <View style={layout.form} pointerEvents={busy ? "none" : "auto"}>
        {!error && !unavailable && !sandbox?.blocked && (
          <DiscoveryHint
            stage={problem ? 2 : 3}
            text={
              problem ||
              (kind === "once"
                ? `Review the message and run time. Choose ${title} to confirm.`
                : `Check the next runs and when the task ends. Choose ${title} to confirm.`)
            }
          />
        )}
        {props.duplicate &&
          input &&
          input.prompt === draft.prompt &&
          (!input.threadId || (draft.target === "thread" && draft.threadId === input.threadId)) && (
            <Notice>An active task already uses this message.</Notice>
          )}
        {template && <Notice>The original task and its run history stay unchanged.</Notice>}
        {schedule?.status === "paused" && !props.changed && <Notice>Saving changes keeps this task paused.</Notice>}
        {input?.check && draft.newThread ? (
          <PlannedTarget spec={draft.newThread} project={project} worker={worker} />
        ) : (
          <ScheduleTarget draft={draft} change={change} sandbox={sandbox} fixed={schedule?.target === "thread"} />
        )}
        {unavailable ? <Notice error>{unavailable}</Notice> : null}
        <Field
          label="Message to the agent"
          multiline
          autoComplete="off"
          returnKeyType="default"
          submitBehavior="newline"
          editable={!busy}
          value={draft.prompt}
          onChangeText={(prompt) => change({ prompt })}
          style={layout.prompt}
        />
        <Field
          label="Task name (optional)"
          maxLength={120}
          value={draft.name}
          editable={!busy}
          onChangeText={(name) => change({ name })}
        />
        <Segmented
          value={kind}
          onChange={(kind) => setForm((value) => ({ ...value, kind }))}
          options={[
            { value: "once", label: "Once" },
            { value: "recurring", label: "Repeat" },
          ]}
        />
        {kind === "once" ? (
          <ScheduleDate title="Run at" value={date} onChange={(date) => setForm((value) => ({ ...value, date }))} />
        ) : (
          <ScheduleRecurrence
            history={history}
            cron={cron}
            setCron={(cron) => setForm((value) => ({ ...value, cron }))}
            timezone={draft.timezone}
            setTimezone={(timezone) => change({ timezone })}
            until={until}
            limit={limit}
            setEnd={(end) => setForm((value) => ({ ...value, ...end }))}
            completed={completed}
          />
        )}
        <RunPolicies draft={draft} kind={kind} change={change} />
      </View>
      {error ? (
        <Notice error>{error}</Notice>
      ) : !unavailable && !sandbox?.blocked && problem && !guided ? (
        <Notice>{problem}</Notice>
      ) : null}
      <Button variant="primary" title={title} busy={busy} disabled={blocked} onPress={() => void save()} />
    </>
  );
}

const layout = StyleSheet.create({ form: { gap: 16 }, prompt: { minHeight: 108 } });

function PlannedTarget({
  spec,
  project,
  worker,
}: {
  spec: ui.NewThreadSchedule;
  project?: ui.Project;
  worker?: ui.Worker;
}) {
  const name = project?.kind === "scratch" ? "No project" : project?.name;

  if (!name || !worker) return null;

  return (
    <Notice>
      Each run opens a new thread in “{name}” on “{worker.name}”. The agent uses {modelDisplayName(spec.model)} with{" "}
      {permissionLabel(spec.permissionMode)} permissions.
    </Notice>
  );
}

function RunPolicies({
  draft,
  kind,
  change,
}: {
  draft: ui.CreateScheduleRequest;
  kind: string;
  change: (patch: Partial<ui.CreateScheduleRequest>) => void;
}) {
  return (
    <>
      <SettingChoice
        title="If a run is missed"
        description={
          draft.target === "new_thread" && draft.newThread?.placement !== "specific"
            ? "This applies after a gateway outage or 2 minutes without an eligible worker in the pool."
            : "This applies if the gateway was offline at the scheduled time."
        }
        value={draft.missedPolicy}
        onChange={(missedPolicy) => change({ missedPolicy })}
        options={[
          { value: "run_once", label: "Run once when back" },
          { value: "skip", label: "Skip it" },
        ]}
      />
      {draft.target === "new_thread" && kind === "recurring" && (
        <SettingChoice
          title="If the previous run hasn’t finished"
          value={draft.concurrency}
          onChange={(concurrency) => change({ concurrency })}
          options={[
            { value: "skip_if_running", label: "Skip the next run" },
            { value: "allow", label: "Start another thread" },
          ]}
        />
      )}
    </>
  );
}
