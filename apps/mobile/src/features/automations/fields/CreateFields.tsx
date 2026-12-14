import { useMemo, useState } from "react";
import { PermissionMode, Provider, type ui } from "@canopy/contracts";
import type { Action, Trigger } from "@canopy/domain/automations";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { modelDisplayName } from "@canopy/domain/model-name";
import { useOverview } from "../../../state/overview";
import { useOverviewThreadStore } from "../../../state/overview-threads";
import { Checkbox } from "../../../ui/Checkbox";
import { Notice } from "../../../ui/components";
import { SelectField } from "../../../ui/Picker";
import { PickerAnchorContext, usePickerAnchor } from "../../../ui/PickerPopover";
import { ProviderIcon } from "../../../ui/ProviderIcon";
import {
  defaultModel,
  modelSections,
  profileValue,
  providerName,
  useModelCatalog,
  type ModelSection,
} from "../../models/catalog";
import { ModelPickerSheet } from "../../models/ModelPicker";
import { ModelRefreshButton } from "../../models/ModelRefreshButton";
import { permissionLabel } from "../../threads/permissions";
import { ChoiceField, ProjectField } from "./ChoiceField";
import { TemplateField } from "./TemplateField";

type Create = Extract<Action, { kind: "create" }>;

interface Props {
  step: Create;
  onChange: (step: Create) => void;
}

function placements(project: ui.Project | undefined, workers: ui.Worker[]) {
  return (project?.workspaces ?? []).flatMap((workspace) => {
    const worker = workers.find((w) => w.id === workspace.workerId && !w.nodeId && !w.revokedAt);

    return worker ? [{ worker, workspace }] : [];
  });
}

export function CreateFields({ step, trigger, onChange }: Props & { trigger: Trigger }) {
  const overview = useOverview();
  const projects = overview.projects.filter((p) => !p.nodeId && !p.archivedAt);
  const project = projects.find((p) => p.id === step.projectId);
  const choices = placements(project, overview.workers);
  const selected = choices.find((item) => item.workspace.id === step.workspaceId);
  const worker = selected?.worker;

  function place(next: ui.Project, workspaceId?: string) {
    const options = placements(next, overview.workers);

    const choice = workspaceId
      ? options.find((item) => item.workspace.id === workspaceId)
      : options.length === 1
        ? options[0]
        : undefined;

    const keep = choice?.worker.providerInstances.some(
      (instance) =>
        instance.enabled &&
        instance.available &&
        instance.harness === step.provider &&
        supportsThreadPermission(instance.harness, PermissionMode.ASK) &&
        profileValue(instance.id) === profileValue(step.providerProfileId),
    );

    onChange({
      ...step,
      projectId: next.id,
      workspaceId: choice?.workspace.id ?? "",
      worktree: step.worktree && next.kind !== "scratch" && !!choice?.worker.worktrees,
      provider: keep ? step.provider : Provider.UNSPECIFIED,
      providerProfileId: keep ? step.providerProfileId : "",
      model: keep ? step.model : "",
    });
  }

  return (
    <>
      <ProjectField projects={projects} value={step.projectId} onChange={place} />
      {(trigger.kind === "issue" || trigger.kind === "pull") && (
        <Notice>
          {project && project.id === trigger.projectId
            ? trigger.kind === "issue"
              ? "Canopy automatically links the new thread to the issue."
              : "Canopy automatically links the new thread to the pull request."
            : trigger.kind === "issue"
              ? "Choose the same project as the trigger to link the new thread to the issue automatically."
              : "Choose the same project as the trigger to link the new thread to the pull request automatically."}
        </Notice>
      )}
      <ChoiceField
        label="Workspace"
        options={choices.map(({ workspace, worker }) => ({
          value: workspace.id,
          label: worker.name,
          description: workspace.rootPath || workspace.label,
          wrapLabel: true,
          online: worker.online,
          badge: worker.online ? "Online" : "Offline",
        }))}
        value={step.workspaceId}
        placeholder={
          !project ? "Choose a project first" : choices.length ? "Choose a workspace" : "No local workspaces"
        }
        onChange={(id) => {
          if (project) place(project, id);
        }}
      />
      {selected && <Notice>{selected.workspace.rootPath || selected.workspace.label}</Notice>}
      {project && project.kind !== "scratch" && (worker?.worktrees || step.worktree) && (
        <Checkbox
          label="Create a worktree for each run"
          checked={step.worktree}
          onChange={(worktree) => onChange({ ...step, worktree })}
        />
      )}
      <AgentField step={step} onChange={onChange} worker={worker} />
      <TemplateField title value={step.title} trigger={trigger} onChange={(title) => onChange({ ...step, title })} />
      <TemplateField value={step.prompt} trigger={trigger} onChange={(prompt) => onChange({ ...step, prompt })} />
    </>
  );
}

// Before a worker has reported its catalog, offer its default, CLI aliases and recent models.
function withFallbacks(section: ModelSection, threads: ui.Thread[]) {
  const { provider, profileId, choices } = section;

  if (choices.some((choice) => choice.model)) return section;

  const recent = threads
    .filter(
      (thread) =>
        thread.provider === provider &&
        thread.model &&
        (provider !== Provider.ACP || profileValue(thread.providerProfileId) === profileId),
    )
    .sort((a, b) => Number((b.createdAt?.seconds ?? 0n) - (a.createdAt?.seconds ?? 0n)));

  const aliases = provider === Provider.CLAUDE ? ["opus", "sonnet", "haiku"] : [];
  const models = new Set(["", ...aliases, ...[...new Set(recent.map((thread) => thread.model))].slice(0, 8)]);

  return {
    ...section,
    choices: [...models].map((model) => ({ ...defaultModel(section, model), isDefault: !model })),
  };
}

function AgentField({ worker, step, onChange }: Props & { worker: ui.Worker | undefined }) {
  const [open, setOpen] = useState<boolean>();
  const anchor = usePickerAnchor();
  const catalog = useModelCatalog(worker?.id);
  const store = useOverviewThreadStore();
  const { provider, providerProfileId, model } = step;
  const profileId = profileValue(providerProfileId);

  const sections = useMemo(
    () =>
      modelSections(worker, catalog, undefined, true)
        .filter((section) => supportsThreadPermission(section.provider, PermissionMode.ASK))
        .map((section) => {
          const group = withFallbacks(section, store.snapshot());

          if (
            group.provider !== provider ||
            group.profileId !== profileId ||
            group.choices.some((choice) => choice.model === model)
          )
            return group;

          return { ...group, choices: [...group.choices, { ...defaultModel(group, model), isDefault: !model }] };
        }),
    [worker, catalog, store, provider, profileId, model],
  );

  const group = sections.find((item) => item.provider === provider && item.profileId === profileId);
  const selected = group?.choices.find((choice) => choice.model === model);
  const profile = group?.title ?? [providerName(provider), profileId].filter(Boolean).join(" · ");

  return (
    <>
      <SelectField
        ref={anchor}
        label="Agent and model"
        value={provider ? [selected?.name || modelDisplayName(model), profile].join(" · ") : "Choose a model"}
        leading={group && <ProviderIcon provider={group.provider} agentId={group.agentId} />}
        expanded={!!open}
        disabled={!sections.length}
        onPress={() => setOpen(true)}
      />
      {worker && open !== undefined && (
        <PickerAnchorContext value={anchor}>
          <ModelPickerSheet
            title="Agent and model"
            visible={open}
            instanceTabs
            showProfile
            value={selected?.key}
            sections={sections}
            searchAction={(key) => <ModelRefreshButton worker={worker} section={sections.find((s) => s.key === key)} />}
            onClose={() => setOpen(false)}
            onDismiss={() => setOpen((visible) => visible || undefined)}
            onSelect={(choice) =>
              onChange({ ...step, provider: choice.provider, providerProfileId: choice.profileId, model: choice.model })
            }
          />
        </PickerAnchorContext>
      )}
      <Notice>
        {worker && !worker.online
          ? "This worker is offline. Start it or choose another workspace."
          : worker && !sections.length
            ? "No agents are available. Check this worker’s providers."
            : worker && provider && !group
              ? "This agent is unavailable. Choose another model."
              : `New threads use “${permissionLabel(PermissionMode.ASK)}” permissions.`}
      </Notice>
    </>
  );
}
