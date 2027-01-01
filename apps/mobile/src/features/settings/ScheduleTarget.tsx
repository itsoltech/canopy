import { useMemo } from "react";
import { create } from "@bufbuild/protobuf";
import { PermissionMode, Provider, ui } from "@canopy/contracts";
import { useOverview } from "../../state/overview";
import { useOverviewThreads } from "../../state/overview-threads";
import { useAppearance } from "../../state/appearance";
import { Field, Notice } from "../../ui/components";
import { SettingChoice } from "./SettingsGroup";
import { SettingsModel } from "./SettingsModels";
import { SchedulePermissions } from "./SchedulePermissions";
import { scheduleThreadAvailable } from "./schedule-form";
import { visibleInThreadList } from "@canopy/client-state/sidebar-threads";
import { useDevicePreferences } from "./device-preferences";
import { availablePermission, permissionLabel } from "../threads/permissions";
import { useWorkerOptions } from "../computers/worker-options";
import { ChoiceField } from "../automations/fields/ChoiceField";
import { projectAwayReason } from "@canopy/client-state/linked-snapshot";
import { awayReason, formatPresenceTime } from "@canopy/domain/computer-presence";
import {
  scheduleSandboxChoices,
  scheduledSandboxLabel,
  scheduleThreadWorkers,
  type ScheduleSandboxChoices,
} from "./schedule-sandbox";
import { scheduledFullAccessUnavailable } from "@canopy/client-state/schedule-display";

export function useScheduleSandbox(
  draft: ui.CreateScheduleRequest,
  project: ui.Project | undefined,
  schedule: ui.Schedule | undefined,
  template: ui.Schedule | undefined,
) {
  const { workers } = useOverview();
  const { user } = useAppearance();
  const spec = draft.newThread;

  if (draft.target !== "new_thread" || spec?.permissionMode !== PermissionMode.FULL_AUTO) return undefined;

  return scheduleSandboxChoices({
    spec,
    workers: scheduleThreadWorkers(project, workers, spec),
    profiles: user?.sandboxProfiles?.profiles ?? [],
    saved: schedule?.newThread?.sandboxProfile?.profile,
    template: template?.newThread?.sandboxProfile?.profile,
  });
}

export function ScheduleTarget({
  draft,
  change,
  sandbox,
  fixed,
}: {
  draft: ui.CreateScheduleRequest;
  change: (v: Partial<ui.CreateScheduleRequest>) => void;
  sandbox?: ScheduleSandboxChoices;
  fixed: boolean;
}) {
  return (
    <>
      <SettingChoice
        title="Run the task"
        value={draft.target}
        onChange={(target) => change({ target })}
        options={[
          { value: "thread", label: fixed ? "In the original thread" : "In an existing thread" },
          { value: "new_thread", label: "Start a new thread each run", wrapLabel: true },
        ]}
      />
      {draft.target === "thread" ? (
        <ExistingThread fixed={fixed} value={draft.threadId} onChange={(threadId) => change({ threadId })} />
      ) : (
        <ScheduleThread value={draft.newThread} sandbox={sandbox} onChange={(newThread) => change({ newThread })} />
      )}
    </>
  );
}

function ExistingThread({ fixed, value, onChange }: { fixed: boolean; value: string; onChange: (id: string) => void }) {
  const threads = useOverviewThreads();
  const { includeAutoresearch } = useDevicePreferences().view;
  const { computers, projects } = useOverview();
  const thread = threads.find((entry) => entry.id === value);

  const options = useMemo(() => {
    if (fixed) return [];
    const names = new Map(projects.map((project) => [project.id, project.name]));

    return threads
      .filter((t) => scheduleThreadAvailable(t) && (t.id === value || visibleInThreadList(t, includeAutoresearch)))
      .map((t) => {
        const reason = t.nodeId
          ? awayReason(
              computers.find((computer) => computer.nodeId === t.nodeId),
              formatPresenceTime,
            )
          : undefined;

        return {
          value: t.id,
          label: t.title || "Untitled thread",
          wrapLabel: true,
          disabled: Boolean(reason),
          description: reason || names.get(t.projectId),
        };
      });
  }, [threads, computers, projects, fixed, includeAutoresearch, value]);

  const permissions =
    thread &&
    (thread.sandboxProfile || thread.permissionMode === PermissionMode.FULL_AUTO
      ? scheduledSandboxLabel(thread.sandboxProfile)
      : permissionLabel(thread.permissionMode));

  return (
    <>
      {fixed ? (
        <Notice>
          {thread?.title ? `This task runs in “${thread.title}”. ` : ""}Duplicate the task to use another existing
          thread.
        </Notice>
      ) : (
        <ChoiceField
          label="Thread"
          value={value}
          onChange={onChange}
          search="Search threads"
          options={options}
          placeholder={options.length ? "Choose a thread" : "No active threads"}
        />
      )}
      {permissions && <Notice>Uses thread permissions · {permissions}</Notice>}
    </>
  );
}

function ScheduleThread({
  value,
  sandbox,
  onChange,
}: {
  value?: ui.NewThreadSchedule;
  sandbox?: ScheduleSandboxChoices;
  onChange: (v: ui.NewThreadSchedule) => void;
}) {
  const { projects, workers, computers } = useOverview();
  const workerOptions = useWorkerOptions();
  const draft = create(ui.NewThreadScheduleSchema, value);

  const change = (patch: Partial<ui.NewThreadSchedule>) =>
    onChange(create(ui.NewThreadScheduleSchema, { ...draft, ...patch }));

  const project = projects.find((p) => p.id === draft.projectId);

  const candidates = scheduleThreadWorkers(project, workers, draft);

  return (
    <>
      <ChoiceField
        label="Project"
        search="Search projects"
        placeholder="Choose a project"
        value={draft.projectId}
        onChange={(projectId) => change({ projectId, workspaceId: "" })}
        options={projects
          .filter((p) => !p.archivedAt)
          .map((p) => ({
            value: p.id,
            label: p.kind === "scratch" ? "No project" : p.name,
            wrapLabel: true,
            disabled: Boolean(projectAwayReason(p, workers, computers)),
            description: projectAwayReason(p, workers, computers),
          }))}
      />
      <SettingChoice
        title="Placement"
        value={draft.placement || "any"}
        onChange={(placement) => change({ placement })}
        options={[
          { value: "any", label: "Any available computer" },
          { value: "least_busy", label: "Least busy" },
          { value: "round_robin", label: "Round robin" },
          { value: "specific", label: "Specific worker" },
        ]}
      />
      {draft.placement === "specific" && (
        <SettingChoice
          title="Workspace"
          value={draft.workspaceId}
          onChange={(workspaceId) => change({ workspaceId })}
          options={workerOptions(workers.filter((w) => project?.workspaces.some((ws) => ws.workerId === w.id))).flatMap(
            (option) =>
              (project?.workspaces.filter((w) => w.workerId === option.value) ?? []).map((w) => ({
                ...option,
                value: w.id,
              })),
          )}
        />
      )}
      <SettingsModel
        value={{
          provider: draft.provider,
          profileId: draft.providerProfileId,
          model: draft.model,
          effort: draft.effort,
        }}
        onChange={(c, effort) =>
          change({
            provider: c.provider,
            providerProfileId: c.profileId,
            model: c.model,
            effort,
            ...(c.provider === Provider.ACP
              ? {
                  permissionMode: availablePermission(c.provider, draft.permissionMode),
                  sandboxProfileId: sandbox?.selectionId(""),
                }
              : !sandbox?.value && { permissionMode: availablePermission(c.provider, draft.permissionMode) }),
          })
        }
      />
      <SchedulePermissions draft={draft} change={change} sandbox={sandbox} />
      {draft.permissionMode === PermissionMode.FULL_ACCESS &&
        candidates.length > 0 &&
        !candidates.some((worker) => worker.fullAccess) && <Notice>{scheduledFullAccessUnavailable}</Notice>}
      <Field label="Thread title" value={draft.title} onChangeText={(title) => change({ title })} />
      <SettingChoice
        title="Workspace mode"
        value={draft.workspaceMode}
        onChange={(workspaceMode) => change({ workspaceMode })}
        options={[
          { value: ui.WorkspaceMode.UNSPECIFIED, label: "Use project default" },
          { value: ui.WorkspaceMode.CHECKOUT, label: "Current checkout" },
          { value: ui.WorkspaceMode.NEW_WORKTREE, label: "New worktree" },
        ]}
      />
      <Field label="Base ref" value={draft.baseRef} onChangeText={(baseRef) => change({ baseRef })} />
    </>
  );
}
