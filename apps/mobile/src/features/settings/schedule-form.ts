import { create } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { PermissionMode, ui } from "@canopy/contracts";
import {
  duplicateSchedulePermission,
  duplicateScheduleTimes,
  describeCron,
} from "@canopy/client-state/schedule-display";
import { presetCron, readPreset } from "@canopy/client-state/discovery/schedule-presets";
import type { ScheduleInput } from "../explore/actions";

export interface ScheduleStart {
  schedule?: ui.Schedule;
  template?: ui.Schedule;
  input?: ScheduleInput;
  defaultThreadId?: string;
  newThreadByDefault?: boolean;
}

export interface ScheduleEnd {
  until: string;
  // An empty field in a limited schedule must never become an unlimited one.
  limit?: string;
}

export interface ScheduleForm extends ScheduleEnd {
  draft: ui.CreateScheduleRequest;
  kind: string;
  date: string;
  cron: string;
}

const iso = (time?: Timestamp) => (time ? timestampDate(time).toISOString() : "");

export function scheduleThreadAvailable(thread: ui.Thread) {
  return !thread.archivedAt && thread.status !== "archived" && !thread.deletedAt && !thread.worktree?.removedAt;
}

export function cronFieldsProblem(cron: string) {
  if (cron.trim().split(/\s+/).length !== 5) return "Enter all 5 parts of the cron expression.";
}

function threadFor({ schedule, template, input, defaultThreadId }: ScheduleStart) {
  const saved = (schedule ?? template)?.newThread;

  if (!saved) {
    if (input?.newThread) return input.newThread;

    if (input?.projectId && !input.threadId && !defaultThreadId)
      return create(ui.NewThreadScheduleSchema, {
        projectId: input.projectId,
        placement: "any",
        permissionMode: PermissionMode.ASK,
      });

    return;
  }

  const savedId = saved.sandboxProfile?.profile?.id;

  return {
    ...saved,
    permissionMode: schedule ? saved.permissionMode : duplicateSchedulePermission(saved.permissionMode),
    sandboxProfileId: savedId ? (schedule ? undefined : savedId) : saved.sandboxProfileId,
    sandboxProfile: undefined,
  };
}

/** A save or refresh never replaces a draft that the owner is still editing. */
export function scheduleForm(start: ScheduleStart): ScheduleForm {
  const { schedule, template, input, defaultThreadId } = start;
  const from = schedule ?? template;
  const copied = template && !schedule ? duplicateScheduleTimes(template, new Date()) : undefined;
  const timing = input?.timing;
  const newThread = threadFor(start);
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const cron = timing ? presetCron({ ...timing, weekday: timing.weekday ?? "1" }) : "0 9 * * 1-5";
  const maxRuns = from?.maxRuns ?? input?.runs ?? (timing ? 5 : 0);
  const startNew = newThread || (!from && !defaultThreadId && !input?.threadId && start.newThreadByDefault);

  return {
    draft: create(ui.CreateScheduleRequestSchema, {
      threadId: from?.threadId || input?.threadId || defaultThreadId,
      prompt: from?.prompt ?? input?.prompt,
      name: from?.configuredName ?? input?.name,
      timezone: from?.kind === "recurring" ? from.timezone || "UTC" : localZone,
      target: from?.target || (startNew ? "new_thread" : "thread"),
      newThread,
      concurrency: from?.concurrency || "skip_if_running",
      missedPolicy: from?.missedPolicy || "run_once",
    }),
    kind: from?.kind || (timing ? "recurring" : "once"),
    date: copied?.runAt.toISOString() ?? iso(schedule?.runAt),
    until: copied?.until?.toISOString() ?? iso(schedule?.until),
    limit: maxRuns ? String(maxRuns) : undefined,
    cron: from?.kind === "recurring" ? from.cron : cron,
  };
}

export function scheduleRequest({ draft, kind, date, cron, until, limit }: ScheduleForm) {
  const spec = draft.target === "new_thread" ? draft.newThread : undefined;

  return create(ui.CreateScheduleRequestSchema, {
    ...draft,
    threadId: draft.target === "thread" ? draft.threadId : "",
    newThread: spec && { ...spec, workspaceId: spec.placement === "specific" ? spec.workspaceId : "" },
    when:
      kind === "recurring"
        ? { case: "cron", value: cron }
        : { case: "runAt", value: timestampFromDate(new Date(date)) },
    until: kind === "recurring" && until ? timestampFromDate(new Date(until)) : undefined,
    maxRuns: kind === "recurring" ? Number(limit ?? 0) : 0,
  });
}

export function limitProblem(limit: string | undefined, completed: number) {
  if (limit === undefined) return;
  const runs = Number(limit);

  if (!/^\d+$/.test(limit) || runs < 1) return "Enter a whole number of runs greater than 0.";

  if (runs > 2_147_483_647) return `Enter up to ${(2_147_483_647).toLocaleString()} runs.`;

  if (runs <= completed) return "Set the limit above the number of completed runs.";
}

export function scheduleProblem({ draft, kind, date, cron, until, limit }: ScheduleForm, completed: number) {
  if (draft.target === "thread" && !draft.threadId) return "Choose a thread or start a new one for each run.";
  const spec = draft.newThread;

  if (draft.target === "new_thread") {
    if (!spec?.projectId) return "Choose a project for the new thread.";

    if (spec.placement === "specific" && !spec.workspaceId) return "Choose a workspace for the new thread.";

    if (!spec.provider) return "Choose a model for the new thread.";
  }

  if (!draft.prompt.trim()) return "Tell the agent what to do.";

  if (kind === "once") return Number.isFinite(Date.parse(date)) ? undefined : "Choose the date and time.";

  if (!draft.timezone) return "Choose a time zone.";

  if (until && !Number.isFinite(Date.parse(until))) return "Choose an end date.";

  return cronFieldsProblem(cron) ?? limitProblem(limit, completed);
}

export function scheduleWhen(schedule: ui.Schedule) {
  if (schedule.kind !== "recurring") return schedule.runAt ? timestampDate(schedule.runAt).toLocaleString() : "";
  const time = readPreset(schedule.cron) ? describeCron(schedule.cron) : schedule.cron;

  return `${time} (${schedule.timezone || "UTC"})`;
}

export function scheduledMessage(schedule: ui.Schedule) {
  const when = scheduleWhen(schedule);

  if (!when) return "Task scheduled.";

  if (schedule.kind !== "recurring") return `Task scheduled for ${when}.`;
  const count = schedule.maxRuns;
  const limit = count === 1 ? "1 run" : `${count.toLocaleString()} runs`;

  if (schedule.until) {
    const until = timestampDate(schedule.until).toLocaleString(undefined, { timeZoneName: "short" });

    return count
      ? `Task scheduled. ${when} until ${until} or ${limit}, whichever comes first.`
      : `Task scheduled. ${when} until ${until}.`;
  }

  return count ? `Task scheduled. ${when} for ${limit}.` : `Task scheduled. ${when} with no end date.`;
}
