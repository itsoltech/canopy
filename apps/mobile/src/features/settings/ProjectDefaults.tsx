import { useState } from "react";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import { useOverview } from "../../state/overview";
import { useAppearance } from "../../state/appearance";
import { Button } from "../../ui/components";
import { SettingsGroup, SettingSelectRow, SettingChoice } from "./SettingsGroup";
import { useSettingsResource } from "./resource";
import { DefaultModels } from "./SettingsModels";
import { PullRequestSettings } from "./PullRequestSettings";
import { DefaultResets } from "./DefaultResets";
import { availablePermission, PermissionPickerSheet, permissionLabel } from "../threads/permissions";
import { useWorkerOptions } from "../computers/worker-options";
import { threadDefaultsWrite } from "./thread-defaults-write";
import { AgentRolesSetting } from "../agent-roles/AgentRolesSetting";

export type ProjectResource = ReturnType<typeof useSettingsResource<ui.GetSettingsResponse>>;

export function ProjectDefaults({ project, resource }: { project: ui.Project; resource: ProjectResource }) {
  const { workers } = useOverview();
  const workerOptions = useWorkerOptions();
  const settings = useAppearance();
  const [permission, setPermission] = useState(false);
  const row = resource.data?.projects.find((p) => p.projectId === project.id);
  const value = create(ui.ThreadDefaultsSchema, row?.threadDefaults);
  const inherited = settings.user?.threadDefaults;
  const defaults = effectiveThreadDefaults(inherited, value);
  const permissionProvider = defaults.useLastAgent ? undefined : defaults.provider;
  const modeLabel = permissionLabel(availablePermission(permissionProvider, defaults.permissionMode));

  const save = async (patch: Partial<ui.ThreadDefaults>) =>
    !!(await resource.run((api) =>
      api.updateProjectSettings({
        projectId: project.id,
        threadDefaults: threadDefaultsWrite(value, patch),
        expectedVersion: row?.version ?? 0n,
      }),
    ));

  return (
    <>
      <DefaultResets value={value} onChange={save} inherited disabled={resource.busy}>
        <SettingsGroup title="Thread defaults" description="Use account defaults unless this project overrides them.">
          <SettingChoice
            title="Worker"
            disabled={resource.busy}
            value={value.workspaceId}
            onChange={(workspaceId) => save({ workspaceId })}
            options={[
              { value: "", label: "Use my default" },
              ...workerOptions(
                workers.filter((worker) => project.workspaces.some((w) => w.workerId === worker.id)),
                false,
              ).flatMap((option) =>
                project.workspaces.filter((w) => w.workerId === option.value).map((w) => ({ ...option, value: w.id })),
              ),
            ]}
          />
          <SettingChoice<Provider | "last" | "any">
            title="Agent"
            disabled={resource.busy}
            value={
              value.useLastAgent === true
                ? "last"
                : value.provider || (value.useLastAgent === false ? "any" : Provider.UNSPECIFIED)
            }
            onChange={(provider) =>
              save(
                provider === "last"
                  ? { provider: Provider.UNSPECIFIED, providerProfileId: "", useLastAgent: true }
                  : provider === "any"
                    ? { provider: Provider.UNSPECIFIED, providerProfileId: "", useLastAgent: false }
                    : {
                        provider,
                        providerProfileId: "",
                        permissionMode: availablePermission(provider, value.permissionMode),
                        useLastAgent: provider ? false : undefined,
                      },
              )
            }
            options={[
              { value: Provider.UNSPECIFIED, label: "Use my default" },
              { value: "last", label: "Last used" },
              { value: "any", label: "Any available" },
              { value: Provider.CLAUDE, label: "Claude" },
              { value: Provider.CODEX, label: "Codex" },
              { value: Provider.GROK, label: "Grok" },
              { value: Provider.ANTIGRAVITY, label: "Antigravity" },
              { value: Provider.ACP, label: "ACP agent" },
            ]}
          />
          {value.useLastAgent !== true && !!value.provider && (
            <DefaultModels disabled={resource.busy} value={value} onChange={save} />
          )}
          <ProjectAgentRoles project={project} resource={resource} inherited={inherited?.agentRolesEnabled ?? false} />
          <SettingSelectRow
            title="Permissions"
            description="New threads of this project use this approval policy."
            disabled={resource.busy}
            value={value.permissionMode ? modeLabel : `Use my default (${modeLabel})`}
            expanded={permission}
            onPress={() => setPermission(true)}
          />
          <PermissionPickerSheet
            provider={permissionProvider}
            visible={permission}
            onClose={() => setPermission(false)}
            value={availablePermission(permissionProvider, value.permissionMode)}
            onSelect={(permissionMode) => save({ permissionMode })}
          />
          <Button
            title="Restore account defaults"
            disabled={resource.busy}
            onPress={() =>
              void resource.run((api) =>
                api.updateProjectSettings({
                  projectId: project.id,
                  threadDefaults: threadDefaultsWrite({
                    autoArchiveOnMerge: value.autoArchiveOnMerge,
                    notifyOnLinkedPullRequests: value.notifyOnLinkedPullRequests,
                  }),
                  expectedVersion: row?.version ?? 0n,
                }),
              )
            }
          />
        </SettingsGroup>
      </DefaultResets>
      <PullRequestSettings
        value={value}
        inherited={inherited ?? create(ui.ThreadDefaultsSchema)}
        disabled={resource.busy}
        onChange={save}
      />
    </>
  );
}

/** Roles on, off or your default for this project; only this field changes. */
function ProjectAgentRoles({
  project,
  resource,
  inherited,
}: {
  project: ui.Project;
  resource: ProjectResource;
  inherited: boolean;
}) {
  const row = resource.data?.projects.find((p) => p.projectId === project.id);
  const value = create(ui.ThreadDefaultsSchema, row?.threadDefaults);

  return (
    <AgentRolesSetting
      project
      value={value.agentRolesEnabled}
      inherited={inherited}
      disabled={resource.busy}
      onChange={(agentRolesEnabled) =>
        void resource.run((api) =>
          api.updateProjectSettings({
            projectId: project.id,
            // A direct patch changes only this default; clearing it inherits yours.
            expectedVersion: row?.version ?? 0n,
            agentRolesEnabled,
            clearAgentRolesEnabled: agentRolesEnabled === undefined,
          }),
        )
      }
    />
  );
}
