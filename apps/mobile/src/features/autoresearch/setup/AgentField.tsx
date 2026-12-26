import { useMemo, useState } from "react";
import { PermissionMode, Provider, type ui } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { useOverviewThreadStore } from "../../../state/overview-threads";
import { Field, Notice } from "../../../ui/components";
import { SelectField } from "../../../ui/Picker";
import { PickerAnchorContext, usePickerAnchor } from "../../../ui/PickerPopover";
import { ProviderIcon } from "../../../ui/ProviderIcon";
import { defaultModel, modelSections, profileValue, useModelCatalog, type ModelSection } from "../../models/catalog";
import { ModelPickerSheet } from "../../models/ModelPicker";
import { ModelRefreshButton } from "../../models/ModelRefreshButton";
import type { Agent } from "./config";

function fallbackChoices(section: ModelSection, threads: ui.Thread[]) {
  const { provider, profileId } = section;

  const recent = threads
    .filter(
      (thread) =>
        thread.provider === provider &&
        thread.model &&
        (provider !== Provider.ACP || profileValue(thread.providerProfileId) === profileId),
    )
    .sort((a, b) => Number((b.createdAt?.seconds ?? 0n) - (a.createdAt?.seconds ?? 0n)));

  const aliases = provider === Provider.CLAUDE ? ["opus", "sonnet", "haiku"] : [];
  const models = new Set([...aliases, ...[...new Set(recent.map((thread) => thread.model))].slice(0, 8)]);

  return [...models].map((model) => ({ ...defaultModel(section, model), isDefault: !model }));
}

export function useResearchModels(worker: ui.Worker | undefined, agent: Agent | undefined) {
  const catalog = useModelCatalog(worker?.id);
  const threads = useOverviewThreadStore();

  const sections = useMemo(
    () =>
      modelSections(worker, catalog, undefined, true)
        .filter((section) => supportsThreadPermission(section.provider, PermissionMode.ASK))
        .map((section) =>
          section.choices.some((choice) => choice.model)
            ? { ...section, choices: section.choices.filter((choice) => choice.model) }
            : { ...section, choices: fallbackChoices(section, threads.snapshot()) },
        ),
    [worker, catalog, threads],
  );

  const group = sections.find((item) => item.provider === agent?.provider && item.profileId === agent.profileId);
  const incomplete = catalog.some((item) => item.detail);

  const modelIssue = !worker
    ? undefined
    : !sections.length
      ? "No agents are available. Check the worker’s providers in Settings → Workers."
      : agent && !group
        ? "This agent is unavailable. Choose another model."
        : undefined;

  return { sections, group, incomplete, modelIssue };
}

function withManualEntry(section: ModelSection) {
  const { provider, profileId } = section;

  const enter: Agent = {
    key: `custom:${section.key}`,
    name: "Enter a model ID",
    provider,
    profileId,
    model: "",
    custom: true,
  };

  return { ...section, choices: [...section.choices, enter] };
}

export function AgentField({
  worker,
  models,
  agent,
  onChange,
  busy,
}: {
  worker?: ui.Worker;
  models: ReturnType<typeof useResearchModels>;
  agent?: Agent;
  onChange: (choice: Agent) => void;
  busy: boolean;
}) {
  const { sections, group, incomplete } = models;
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState<boolean>();
  const label = agent?.custom ? "Custom model" : agent?.name;

  return (
    <>
      <SelectField
        ref={anchor}
        label="Agent and model"
        value={label && group ? `${label} · ${group.title}` : worker ? "Choose a model" : "Choose a worker first"}
        leading={group && <ProviderIcon provider={group.provider} agentId={group.agentId} />}
        expanded={!!open}
        disabled={busy || !sections.length}
        onPress={() => setOpen(true)}
      />
      {worker && open !== undefined && (
        <PickerAnchorContext value={anchor}>
          <ModelPickerSheet<Agent>
            title="Agent and model"
            visible={open}
            instanceTabs
            showProfile
            value={agent?.key}
            sections={sections.map(withManualEntry)}
            searchAction={(key) => <ModelRefreshButton worker={worker} section={sections.find((s) => s.key === key)} />}
            onClose={() => setOpen(false)}
            onDismiss={() => setOpen((visible) => visible || undefined)}
            onSelect={(next) => {
              if (!next.custom || next.key !== agent?.key) onChange(next);
            }}
          />
        </PickerAnchorContext>
      )}
      {agent?.custom && group && (
        <Field
          label="Model ID"
          value={agent.model}
          editable={!busy}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={256}
          onChangeText={(model) => onChange({ ...agent, model })}
        />
      )}
      {incomplete && <Notice>The worker’s model list is incomplete. Refresh it in the model picker.</Notice>}
    </>
  );
}
