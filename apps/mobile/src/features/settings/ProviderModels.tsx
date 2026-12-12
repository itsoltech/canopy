import { useState } from "react";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Field, Notice, Sheet } from "../../ui/components";
import { SettingsGroup, SettingToggle } from "./SettingsGroup";
import { SettingsRow } from "./SettingsRow";
import { SettingsInput } from "./SettingsInput";
import { ResourceState, useSettingsResource } from "./resource";
import { instanceCatalog, ProviderModelRefresh, UNFILTERED_MODELS } from "./ProviderModelRefresh";

interface ProviderModelsProps {
  instance: ui.ProviderInstance;
  worker: ui.Worker | undefined;
  workers: readonly ui.Worker[];
  onChanged: () => void;
}

export function ProviderModels({ instance, worker, workers, onChanged }: ProviderModelsProps) {
  const [selected, setSelected] = useState<string>();
  const [query, setQuery] = useState("");

  const resource = useSettingsResource(UNFILTERED_MODELS, (api) => api.listModels({ unfiltered: true }));

  const [draft, setDraft] = useState<ui.InstanceModels>();
  const models = draft ?? instance.models ?? create(ui.InstanceModelsSchema);

  const save = async (patch: Partial<ui.InstanceModels>) => {
    const next = create(ui.InstanceModelsSchema, { ...models, ...patch });

    const result = await resource.run((api) =>
      api.setInstanceModels({ harness: instance.harness, id: instance.id, models: next }),
    );

    if (result) setDraft(result.instance?.models);
    onChanged();

    return !!result;
  };

  const toggle = (key: "favorites" | "hidden" | "shown", id: string, enabled: boolean) =>
    void save({ [key]: enabled ? [...models[key], id] : models[key].filter((m) => m !== id) });

  const catalog = new Map<string, string>();

  for (const entry of resource.data?.workers ?? []) {
    if (worker && entry.workerId !== worker.id) continue;

    for (const model of instanceCatalog(entry, instance)?.models ?? []) {
      catalog.set(model.id, model.displayName || model.id);
    }
  }

  for (const id of models.custom) if (!catalog.has(id)) catalog.set(id, id);

  const search = query.trim().toLowerCase();
  const listed = [...catalog].filter(([id, name]) => `${id} ${name}`.toLowerCase().includes(search));

  return (
    <ResourceState resource={resource} gap={12}>
      <ProviderModelRefresh instance={instance} worker={worker} workers={workers} />
      <Field label="Search models" value={query} onChangeText={setQuery} />
      {listed.length ? (
        <SettingsGroup>
          {listed.map(([id, name]) => {
            const detail = [
              name !== id && id,
              models.favorites.includes(id) && "Favorite",
              models.hidden.includes(id) && "Hidden",
              models.custom.includes(id) && "Custom",
            ];

            return (
              <SettingsRow
                key={id}
                title={name}
                description={detail.filter(Boolean).join(" · ")}
                onPress={() => setSelected(id)}
              />
            );
          })}
        </SettingsGroup>
      ) : (
        !resource.error && <Notice>{search ? "No matching models" : "No models listed yet"}</Notice>
      )}
      <Sheet title="Model settings" visible={selected !== undefined} onClose={() => setSelected(undefined)}>
        {selected !== undefined && (
          <SettingsGroup title={selected}>
            <SettingToggle
              title="Favorite"
              value={models.favorites.includes(selected)}
              disabled={resource.busy}
              onChange={(value) => toggle("favorites", selected, value)}
            />
            <SettingToggle
              title="Hidden"
              value={models.hidden.includes(selected)}
              disabled={resource.busy}
              onChange={(value) => toggle("hidden", selected, value)}
            />
            <SettingToggle
              title="Show provider-hidden model"
              value={models.shown.includes(selected)}
              disabled={resource.busy}
              onChange={(value) => toggle("shown", selected, value)}
            />
          </SettingsGroup>
        )}
        {!!resource.error && <Notice error>{resource.error}</Notice>}
      </Sheet>
      <SettingsInput
        title="Custom model IDs"
        description="One model ID per line."
        value={models.custom.join("\n")}
        busy={resource.busy}
        multiline
        onSave={(value) =>
          save({
            custom: value
              .split("\n")
              .map((v) => v.trim())
              .filter(Boolean),
          })
        }
      />
    </ResourceState>
  );
}
