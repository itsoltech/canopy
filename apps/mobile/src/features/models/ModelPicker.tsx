import { useState, type ReactNode } from "react";
import { Provider } from "@canopy/contracts";
import { PickerSheet } from "../../ui/Picker";
import { Segmented } from "../../ui/Segmented";
import { ProviderIcon } from "../../ui/ProviderIcon";
import type { ModelChoice } from "./catalog";
import { useEffortLabel } from "../settings/display";

type PickerModel = Pick<ModelChoice, "key" | "provider" | "model" | "name"> &
  Partial<Pick<ModelChoice, "favorite" | "isDefault">>;

/** Models grouped by provider instance, with search once the list gets long. */
export function ModelPickerSheet<T extends PickerModel>({
  visible,
  onClose,
  sections,
  value,
  onSelect,
  preferFavorites = false,
  showProfile = false,
  title = "Model",
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  sections: { key: string; title: string; choices: T[]; agentId?: string }[];
  /** `ModelChoice.key` of the current model. */
  value: string | undefined;
  onSelect: (choice: T) => void;
  preferFavorites?: boolean;
  showProfile?: boolean;
  title?: string;
  footer?: ReactNode;
}) {
  const choices = sections.flatMap((s) => s.choices);
  const hasFavorites = choices.some((choice) => choice.favorite);
  const [filter, setFilter] = useState<"favorites" | "all">();
  const [query, setQuery] = useState("");
  const activeFilter = hasFavorites ? (filter ?? (preferFavorites ? "favorites" : "all")) : "all";

  const shown = sections
    .map((section) => ({
      ...section,
      choices: section.choices.filter((choice) => query.trim() || activeFilter === "all" || choice.favorite),
    }))
    .filter((section) => section.choices.length);

  return (
    <PickerSheet
      title={title}
      closeOnSelect={!footer}
      footer={footer}
      visible={visible}
      onClose={onClose}
      search={choices.length > 6 ? "Search models" : undefined}
      onQueryChange={setQuery}
      value={value}
      header={
        hasFavorites ? (
          <Segmented
            compact
            style={{ marginHorizontal: 16, marginVertical: 8 }}
            options={[
              { value: "favorites", label: "Favorites" },
              { value: "all", label: "All" },
            ]}
            value={activeFilter}
            onChange={setFilter}
          />
        ) : undefined
      }
      onSelect={(key) => {
        const picked = choices.find((c) => c.key === key);

        if (picked) onSelect(picked);
      }}
      note={choices.length ? undefined : "The worker has not listed its models yet."}
      sections={shown.map((section) => ({
        id: section.key,
        title:
          showProfile || section.choices[0]?.provider === Provider.ACP || sections.length > 1
            ? section.title
            : undefined,
        wrapTitle: showProfile,
        options: section.choices.map((c) => ({
          value: c.key,
          label: c.name,
          wrapLabel: showProfile,
          accessibilityLabel: showProfile ? `${c.name}, ${section.title}` : undefined,
          badge: c.isDefault && c.model ? "Default" : undefined,
          leading: <ProviderIcon provider={c.provider} agentId={section.agentId} size={18} />,
          keywords: `${c.model} ${section.title}`,
        })),
      }))}
    />
  );
}

/** Reasoning efforts of one model, lowest first; "Default" follows the model's own default. */
export function EffortPickerSheet({
  visible,
  onClose,
  choice,
  value,
  onSelect,
  automatic = false,
}: {
  visible: boolean;
  onClose: () => void;
  choice: (Pick<ModelChoice, "efforts"> & Partial<Pick<ModelChoice, "defaultEffort">>) | undefined;
  value: string;
  onSelect: (effort: string) => void;
  automatic?: boolean;
}) {
  const effortLabel = useEffortLabel();

  return (
    <PickerSheet
      title="Reasoning effort"
      visible={visible}
      onClose={onClose}
      value={value}
      onSelect={onSelect}
      sections={[
        {
          options: [
            ...(automatic ? [{ value: "", label: "Auto" }] : []),
            ...(choice?.efforts ?? []).map((id) => ({
              value: id,
              label: effortLabel(id),
              badge: id === choice?.defaultEffort ? "Default" : undefined,
              icon: "light-bulb" as const,
            })),
          ],
        },
      ]}
    />
  );
}
