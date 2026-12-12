import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import type { bots } from "@canopy/contracts";
import { plural } from "@canopy/domain/humanize";
import { useOverview } from "../../state/overview";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { botProjectOptions } from "@canopy/domain/bot-project-scope";

const MODES = [
  { value: "all", label: "All projects" },
  { value: "selected", label: "Selected projects" },
];

const UNAVAILABLE = "unavailable";

export function BotProjectAccess({
  nodeId,
  initial,
  value,
  disabled,
  onChange,
}: {
  nodeId: string;
  initial: bots.BotProjectScope | undefined;
  value: bots.BotProjectScope | undefined;
  disabled: boolean;
  onChange: (value: bots.BotProjectScope) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const { projects, computers } = useOverview();
  const [picker, setPicker] = useState<"mode" | "projects">();
  const modeAnchor = usePickerAnchor();
  const projectsAnchor = usePickerAnchor();
  const options = useMemo(() => botProjectOptions(projects, computers, nodeId), [projects, computers, nodeId]);
  const available = useMemo(() => new Set(options.map((project) => project.value)), [options]);

  const unavailable = [...new Set([...(initial?.projectIds ?? []), ...(value?.projectIds ?? [])])].filter(
    (id) => !available.has(id),
  );

  if (value?.allProjects === undefined)
    return (
      <View style={{ gap: 6 }}>
        <Text style={[type.body, { fontFamily: font.medium, color: c.text }]}>Project access</Text>
        <Text style={[styles.meta, { color: c.muted }]}>
          Update Canopy on the bot’s computer to change project access.
        </Text>
      </View>
    );

  const mode = value.allProjects ? MODES[0]! : MODES[1]!;
  const selected = new Set(value.projectIds);
  const keepUnavailable = unavailable.some((id) => selected.has(id));

  const projectOptions = [
    ...options.map((option) => ({ ...option, wrapLabel: true })),
    ...(unavailable.length
      ? [{ value: UNAVAILABLE, label: `Keep ${plural(unavailable.length, "unavailable project")}` }]
      : []),
  ];

  function toggle(scope: bots.BotProjectScope, id: string) {
    const ids = id === UNAVAILABLE ? unavailable : [id];
    const next = new Set(selected);
    const remove = ids.some((entry) => next.has(entry));

    for (const entry of ids) {
      if (remove) next.delete(entry);
      else next.add(entry);
    }

    onChange({ ...scope, projectIds: [...next] });
  }

  return (
    <View style={{ gap: 6 }}>
      <SelectField
        ref={modeAnchor}
        label="Project access"
        value={mode.label}
        disabled={disabled}
        expanded={picker === "mode"}
        onPress={() => setPicker("mode")}
      />
      <Text style={[styles.meta, { color: c.muted }]}>Choose which projects this bot can use.</Text>
      {!value.allProjects && (
        <>
          <SelectField
            ref={projectsAnchor}
            label="Selected projects"
            value={selected.size ? `${plural(selected.size, "project")} selected` : "Choose projects"}
            disabled={disabled || !projectOptions.length}
            expanded={picker === "projects"}
            onPress={() => setPicker("projects")}
          />
          {!selected.size && <Text style={[styles.meta, { color: c.muted }]}>No project access</Text>}
          {!!nodeId && (
            <Text style={[styles.meta, { color: c.muted }]}>
              From here, you can select projects on the bot’s computer.
            </Text>
          )}
        </>
      )}
      <PickerSheet
        anchor={modeAnchor}
        title="Project access"
        visible={picker === "mode" && !disabled}
        value={mode.value}
        sections={[{ options: MODES }]}
        onSelect={(nextMode) => onChange({ ...value, allProjects: nextMode === "all" })}
        onClose={() => setPicker(undefined)}
      />
      <PickerSheet
        anchor={projectsAnchor}
        title="Choose projects"
        visible={picker === "projects" && !disabled && !value.allProjects}
        search="Find a project"
        selected={[...selected, ...(keepUnavailable ? [UNAVAILABLE] : [])]}
        sections={[{ options: projectOptions }]}
        onSelect={(id) => toggle(value, id)}
        onClose={() => setPicker(undefined)}
      />
    </View>
  );
}
