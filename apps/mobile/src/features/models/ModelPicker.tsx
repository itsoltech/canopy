import { useState, type ReactNode } from "react";
import { Provider } from "@canopy/contracts";
import { PickerSheet } from "../../ui/Picker";
import { Segmented } from "../../ui/Segmented";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { effortLabel as effortName, type ModelChoice } from "./catalog";
import { useEffortLabel } from "../settings/display";
import { ModelInstanceBar } from "./ModelInstanceBar";

const CHOICE = "choice:";

type PickerModel = Pick<ModelChoice, "key" | "provider" | "model" | "name"> &
  Partial<Pick<ModelChoice, "favorite" | "isDefault">>;

type ModelGroup<T> = { key: string; title: string; choices: T[]; provider?: Provider; agentId?: string };

type ExtraChoice = { key: string; label: string; description?: string };

function pickerSections<T extends PickerModel>(
  sections: ModelGroup<T>[],
  choices: readonly ExtraChoice[],
  {
    showGroups,
    showProfile,
    multiple,
    showDefault,
  }: {
    showGroups: boolean;
    showProfile: boolean;
    multiple: boolean;
    showDefault: boolean;
  },
) {
  const grouped = sections.map((section) => ({
    id: section.key,
    title:
      showGroups && (showProfile || section.choices[0]?.provider === Provider.ACP || multiple)
        ? section.title
        : undefined,
    wrapTitle: showProfile,
    options: section.choices.map((c) => ({
      value: c.key,
      label: c.name,
      wrapLabel: showProfile,
      accessibilityLabel: showProfile ? `${c.name}, ${section.title}` : undefined,
      badge: showDefault && c.isDefault && c.model ? "Default" : undefined,
      leading: <ProviderIcon provider={c.provider} agentId={section.agentId} size={18} />,
      keywords: `${c.model} ${section.title}`,
    })),
  }));

  if (!choices.length) return grouped;

  return [
    {
      id: "choices",
      options: choices.map((c) => ({ value: CHOICE + c.key, label: c.label, description: c.description })),
    },
    ...grouped,
  ];
}

interface ModelPickerSheetProps<T extends PickerModel> {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  sections: ModelGroup<T>[];
  /** `ModelChoice.key` of the current model. */
  value: string | undefined;
  onSelect: (choice: T) => void;
  preferFavorites?: boolean;
  showProfile?: boolean;
  title?: string;
  footer?: ReactNode;
  choices?: readonly ExtraChoice[];
  choice?: string | undefined;
  onChoice?: (key: string) => void;
  /** Defaults to closing unless a footer holds settings. */
  closeOnSelect?: boolean;
  searchAction?: (sectionKey: string | undefined) => ReactNode;
  instanceTabs?: boolean;
}

/**
 * Models grouped by provider instance, with search once the list gets long. `choices` lead the list and are not
 * models ("Off", "Use my default"); `choice` is the chosen one of them.
 */
export function ModelPickerSheet<T extends PickerModel>({
  visible,
  onClose,
  onDismiss,
  sections,
  value,
  onSelect,
  preferFavorites = false,
  showProfile = false,
  title = "Model",
  footer,
  choices = [],
  choice,
  onChoice,
  closeOnSelect = !footer,
  searchAction,
  instanceTabs = false,
}: ModelPickerSheetProps<T>) {
  const models = sections.flatMap((s) => s.choices);
  const hasFavorites = models.some((model) => model.favorite);
  const [filter, setFilter] = useState<"favorites" | "all">();
  const [query, setQuery] = useState("");
  const [instance, setInstance] = useState<string>();
  const activeFilter = hasFavorites ? (filter ?? (preferFavorites ? "favorites" : "all")) : "all";

  const activeTab = (instance === "favorites" ? hasFavorites : sections.some((s) => s.key === instance))
    ? instance
    : preferFavorites && hasFavorites
      ? "favorites"
      : (sections.find((s) => s.choices.some((c) => c.key === value))?.key ?? sections[0]?.key);

  const searching = Boolean(query.trim());

  const visibleSections =
    instanceTabs && !searching && activeTab !== "favorites" ? sections.filter((s) => s.key === activeTab) : sections;

  const favoritesOnly = instanceTabs ? activeTab === "favorites" : activeFilter === "favorites";

  const shown = visibleSections
    .map((section) => ({
      ...section,
      choices: section.choices.filter((choice) => searching || !favoritesOnly || choice.favorite),
    }))
    .filter((section) => section.choices.length);

  return (
    <PickerSheet
      title={title}
      closeOnSelect={closeOnSelect}
      footer={footer}
      focusOnSearchResults={instanceTabs}
      visible={visible}
      onClose={() => {
        setInstance(undefined);
        onClose();
      }}
      onDismiss={() => {
        setQuery("");
        setInstance(undefined);
        onDismiss?.();
      }}
      search={instanceTabs || models.length > 6 ? "Search models" : undefined}
      searchAction={searchAction?.(searching || favoritesOnly ? undefined : activeTab)}
      onQueryChange={setQuery}
      query={query}
      value={choice !== undefined ? CHOICE + choice : value}
      header={
        hasFavorites && !instanceTabs ? (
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
      belowSearch={
        instanceTabs && visible ? (
          <ModelInstanceBar
            instances={sections.flatMap((s) => {
              const provider = s.provider ?? s.choices[0]?.provider;

              return provider === undefined ? [] : [{ key: s.key, label: s.title, provider, agentId: s.agentId }];
            })}
            current={searching ? undefined : activeTab}
            hasFavorites={hasFavorites}
            onPick={(next) => {
              setQuery("");
              setInstance(next);
            }}
          />
        ) : undefined
      }
      onSelect={(key) => {
        if (key.startsWith(CHOICE)) return onChoice?.(key.slice(CHOICE.length));
        const picked = models.find((c) => c.key === key);

        if (picked) onSelect(picked);
      }}
      note={models.length ? undefined : "The worker has not listed its models yet."}
      sections={pickerSections(shown, choices, {
        showGroups: !instanceTabs || searching || favoritesOnly,
        showProfile,
        multiple: sections.length > 1,
        showDefault: !instanceTabs,
      })}
    />
  );
}

/** Reasoning efforts of one model, lowest first, with an optional choice for the empty value. */
export function EffortPickerSheet({
  visible,
  onClose,
  choice,
  value,
  onSelect,
  title = "Reasoning effort",
  defaultOption,
}: {
  visible: boolean;
  onClose: () => void;
  choice: (Pick<ModelChoice, "efforts"> & Partial<Pick<ModelChoice, "defaultEffort">>) | undefined;
  value: string;
  onSelect: (effort: string) => void;
  title?: string;
  defaultOption?: string;
}) {
  const effortLabel = useEffortLabel();

  return (
    <PickerSheet
      title={title}
      visible={visible}
      onClose={onClose}
      value={value}
      onSelect={onSelect}
      sections={[
        {
          options: [
            ...(defaultOption ? [{ value: "", label: defaultOption }] : []),
            ...(choice?.efforts ?? []).map((id) => ({
              value: id,
              label: effortLabel(id),
              accessibilityLabel: effortName(id),
              badge: id === choice?.defaultEffort ? "Default" : undefined,
              icon: "light-bulb" as const,
            })),
          ],
        },
      ]}
    />
  );
}
