import { useMemo, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import type { useAppearance } from "../../state/appearance";
import { PickerSheet } from "../../ui/Picker";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { providerName } from "../models/catalog";
import { availablePermission, permissionLabel, permissionLook, PermissionPickerSheet } from "../threads/permissions";
import { DefaultModels } from "./SettingsModels";
import { DefaultResets } from "./DefaultResets";
import { SettingSelectRow, SettingsGroup } from "./SettingsGroup";
import { useOverview } from "../../state/overview";
import { useWorkerLabel } from "../computers/presence";
import { useWorkerOptions } from "../computers/worker-options";
import { threadDefaultsWrite } from "./thread-defaults-write";
import { FollowUpSettings } from "./FollowUpSettings";
import { SubagentPermissionSettings } from "./SubagentPermissionSettings";
import { AccountConfigNotices } from "./AccountConfigNotices";
import { SandboxProfilesSettings } from "./SandboxProfilesSettings";
import { AutoArchiveSetting, PullRequestNotificationSetting } from "./PullRequestSettings";
import { Button } from "../../ui/components";
import { ThreadAutoArchiveSettings } from "./ThreadAutoArchiveSettings";
import { ThreadRetentionSettings } from "./ThreadRetentionSettings";
import { ThreadDisplaySettings } from "./ThreadDisplaySettings";
import { ConfirmationSettings, ThreadListSettings } from "./ThreadListSettings";
import { TurnActivitySettings } from "./TurnActivitySettings";
import { SettingsTopics } from "./SettingsTopics";
import { AgentRolesSetting } from "../agent-roles/AgentRolesSetting";
import { AdvisorSettingRows } from "../advisor/AdvisorSettingRows";
import { useAdvisorSections } from "../advisor/useAdvisorSections";
import { AdvisorScopeRows } from "../advisor/AdvisorScopeRows";
import { advisorOn } from "../advisor/advisor";
import { advisorCopy } from "@canopy/ui/advisor";

type Settings = ReturnType<typeof useAppearance>;

export function ThreadSettings({ settings }: { settings: Settings }) {
  const defaults = settings.user?.threadDefaults ?? create(ui.ThreadDefaultsSchema);

  const pullRequests = {
    value: defaults,
    disabled: !settings.user || settings.saving,
    onChange: (patch: Partial<ui.ThreadDefaults>) =>
      void settings.update({ threadDefaults: threadDefaultsWrite(defaults, patch) }),
  };

  return (
    <>
      <SettingsTopics
        topics={[
          { id: "new-threads", label: "New threads", content: <NewThreadSettings settings={settings} /> },
          {
            id: "thread-list",
            label: "Thread list",
            content: (
              <>
                <ThreadListSettings />
                <ConfirmationSettings />
                <AccountConfigNotices sections={["general", "sidebar"]} />
              </>
            ),
          },
          {
            id: "conversation",
            label: "Conversation",
            content: (
              <>
                <FollowUpSettings settings={settings} />
                <TurnActivitySettings />
                <ThreadDisplaySettings />
                <SettingsGroup title="Pull requests">
                  <PullRequestNotificationSetting {...pullRequests} />
                </SettingsGroup>
                <AccountConfigNotices sections={["composer"]} />
              </>
            ),
          },
          {
            id: "permissions",
            label: "Sandbox and subagents",
            content: (
              <>
                <SubagentPermissionSettings settings={settings} />
                <SettingsGroup
                  title="Agent roles"
                  description="Named roles a project defines for threads and subagents."
                >
                  <AgentRolesSetting
                    value={settings.user?.threadDefaults?.agentRolesEnabled}
                    inherited={false}
                    disabled={!settings.user || settings.saving}
                    // A direct patch changes only this default.
                    onChange={(agentRolesEnabled) =>
                      void settings.update({ agentRolesEnabled: agentRolesEnabled ?? false })
                    }
                  />
                </SettingsGroup>
                <SandboxProfilesSettings />
              </>
            ),
          },
          {
            id: "archiving",
            label: "Archiving",
            content: (
              <>
                <SettingsGroup title="Pull requests">
                  <AutoArchiveSetting {...pullRequests} />
                </SettingsGroup>
                <ThreadAutoArchiveSettings settings={settings} />
                <AccountConfigNotices sections={["threadAutoArchive"]} />
                <ThreadRetentionSettings settings={settings} />
                <AccountConfigNotices sections={["threadRetention"]} />
              </>
            ),
          },
        ]}
      />
      <AccountConfigNotices sections={["threadDefaults"]} />
    </>
  );
}

function NewThreadSettings({ settings }: { settings: Settings }) {
  const { projects, workers } = useOverview();
  const ownWorkers = useMemo(() => workers.filter((worker) => !worker.nodeId), [workers]);
  const advisorSections = useAdvisorSections(ownWorkers);
  const workerName = useWorkerLabel();
  const [picker, setPicker] = useState<"workspace" | "agent" | "permission" | null>(null);
  const defaults = settings.user?.threadDefaults ?? create(ui.ThreadDefaultsSchema);
  const useLastAgent = defaults.useLastAgent ?? !defaults.provider;
  const close = () => setPicker(null);

  const save = (patch: Partial<ui.ThreadDefaults>) =>
    settings.update({ threadDefaults: threadDefaultsWrite(defaults, patch) });

  const change = (patch: Partial<ui.ThreadDefaults>) => void save(patch);

  const available = projects
    .filter((project) => !project.archivedAt && !project.nodeId)
    .map((project) => ({
      ...project,
      workspaces: project.workspaces.filter((workspace) => !workspace.id.includes("~")),
    }));

  const project = available.find((project) => project.workspaces.some((w) => w.id === defaults.workspaceId));
  const workspace = project?.workspaces.find((w) => w.id === defaults.workspaceId);
  const look = permissionLook(defaults.permissionMode);
  const disabled = !settings.user || settings.saving;

  return (
    <>
      <DefaultResets value={defaults} onChange={change} disabled={!settings.user || settings.saving}>
        <SettingsGroup
          title="New threads"
          description="Defaults for new threads on all your computers and devices. Project defaults override them."
          actions={
            <Button
              title="Restore defaults"
              icon="arrow-path"
              disabled={disabled}
              onPress={() =>
                void settings.update({
                  threadDefaults: threadDefaultsWrite({
                    subagentPermissionMode: defaults.subagentPermissionMode,
                    autoArchiveOnMerge: defaults.autoArchiveOnMerge,
                    notifyOnLinkedPullRequests: defaults.notifyOnLinkedPullRequests,
                    // The advisor has its own group below; restoring these leaves it as it is.
                    advisor: defaults.advisor,
                    advisorProjects: defaults.advisorProjects,
                  }),
                })
              }
            />
          }
        >
          <SettingSelectRow
            title="Project and worker"
            description="Where new threads start, unless you start them from a project."
            value={workspace ? `${project?.name ?? "Project"} · ${workerName(workspace.workerId)}` : "Last used"}
            expanded={picker === "workspace"}
            onPress={() => setPicker("workspace")}
            disabled={disabled}
          >
            <DefaultWorkspacePicker
              projects={available}
              visible={picker === "workspace"}
              onClose={close}
              value={defaults.workspaceId ?? ""}
              onSelect={(workspaceId) => change({ workspaceId })}
            />
          </SettingSelectRow>
          <SettingSelectRow
            title="Agent"
            description="Use the last agent and model settings, or set a default."
            value={useLastAgent ? "Last used" : defaults.provider ? providerName(defaults.provider) : "Any available"}
            leading={
              !useLastAgent && defaults.provider ? <ProviderIcon provider={defaults.provider} size={16} /> : undefined
            }
            expanded={picker === "agent"}
            onPress={() => setPicker("agent")}
            disabled={disabled}
          >
            <DefaultAgentPicker visible={picker === "agent"} onClose={close} defaults={defaults} onChange={change} />
          </SettingSelectRow>
          {!useLastAgent && !!defaults.provider && (
            <DefaultModels disabled={disabled} value={defaults} onChange={save} />
          )}
          <SettingSelectRow
            title="Permissions"
            description="New threads use this approval policy unless the project overrides it."
            value={permissionLabel(defaults.permissionMode)}
            tone={look.tone}
            expanded={picker === "permission"}
            onPress={() => setPicker("permission")}
            disabled={disabled}
          >
            <PermissionPickerSheet
              provider={defaults.useLastAgent ? undefined : defaults.provider}
              visible={picker === "permission"}
              onClose={close}
              value={defaults.permissionMode}
              onSelect={(permissionMode) => change({ permissionMode })}
            />
          </SettingSelectRow>
        </SettingsGroup>
      </DefaultResets>
      <SettingsGroup title={advisorCopy.label} description={advisorCopy.groupHint}>
        <AdvisorSettingRows
          value={defaults.advisor}
          sections={advisorSections}
          disabled={disabled}
          onChange={(advisor) => change({ advisor })}
        />
        {advisorOn(defaults.advisor) && (
          <AdvisorScopeRows
            value={defaults.advisorProjects}
            disabled={disabled}
            onChange={(advisorProjects) => change({ advisorProjects })}
          />
        )}
      </SettingsGroup>
    </>
  );
}

function DefaultWorkspacePicker({
  projects,
  visible,
  onClose,
  value,
  onSelect,
}: {
  projects: ui.Project[];
  visible: boolean;
  onClose: () => void;
  value: string;
  onSelect: (value: string) => void;
}) {
  const { workers } = useOverview();
  const workerOptions = useWorkerOptions();

  return (
    <PickerSheet
      title="Workspace"
      visible={visible}
      onClose={onClose}
      search={projects.length > 6 ? "Search projects" : undefined}
      value={value}
      onSelect={onSelect}
      sections={[
        { options: [{ value: "", label: "Last used", description: "Use the workspace you used last." }] },
        ...projects
          .filter((p) => p.workspaces.length)
          .map((p) => ({
            id: p.id,
            title: p.name,
            options: workerOptions(
              workers.filter((worker) => p.workspaces.some((w) => w.workerId === worker.id)),
              false,
            ).flatMap((option) =>
              p.workspaces.filter((w) => w.workerId === option.value).map((w) => ({ ...option, value: w.id })),
            ),
          })),
      ]}
    />
  );
}

function DefaultAgentPicker({
  visible,
  onClose,
  defaults,
  onChange,
}: {
  visible: boolean;
  onClose: () => void;
  defaults: ui.ThreadDefaults;
  onChange: (patch: Partial<ui.ThreadDefaults>) => void;
}) {
  const useLastAgent = defaults.useLastAgent ?? !defaults.provider;

  return (
    <PickerSheet<Provider | "last">
      title="Agent"
      visible={visible}
      onClose={onClose}
      value={useLastAgent ? "last" : (defaults.provider ?? Provider.UNSPECIFIED)}
      onSelect={(provider) =>
        onChange(
          provider === "last"
            ? { provider: Provider.UNSPECIFIED, providerProfileId: "", useLastAgent: true }
            : {
                provider,
                providerProfileId: "",
                permissionMode: availablePermission(provider, defaults.permissionMode),
                useLastAgent: false,
              },
        )
      }
      sections={[
        {
          options: [
            {
              value: "last",
              label: "Last used",
              description: "Reuse the agent and model from your last message.",
            },
            { value: Provider.UNSPECIFIED, label: "Any available" },
            ...[Provider.CODEX, Provider.CLAUDE, Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP].map((provider) => ({
              value: provider,
              label: providerName(provider),
              leading: <ProviderIcon provider={provider} size={18} />,
            })),
          ],
        },
      ]}
    />
  );
}
