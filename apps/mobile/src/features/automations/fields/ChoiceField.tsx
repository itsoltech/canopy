import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { PickerSheet, SelectField, type PickerOption } from "../../../ui/Picker";
import { usePickerAnchor } from "../../../ui/PickerPopover";

export function ChoiceField<T extends string>({
  label,
  value,
  options,
  inline,
  placeholder = "Choose",
  search,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly PickerOption<T>[];
  inline?: boolean;
  placeholder?: string;
  search?: string;
  onChange: (value: T) => void;
}) {
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState<boolean>();

  return (
    <>
      <SelectField
        ref={anchor}
        label={label}
        inline={inline}
        value={options.find((item) => item.value === value)?.label ?? placeholder}
        disabled={!options.length}
        expanded={!!open}
        onPress={() => setOpen(true)}
      />
      {open !== undefined && (
        <PickerSheet
          anchor={anchor}
          visible={open}
          title={label}
          value={value}
          search={search}
          sections={[{ options: [...options] }]}
          onSelect={(next) => {
            if (next !== value) onChange(next);
          }}
          onClose={() => setOpen(false)}
          onDismiss={() => setOpen((visible) => visible || undefined)}
        />
      )}
    </>
  );
}

export function ProjectField({
  projects,
  value,
  inline,
  onChange,
}: {
  projects: ui.Project[];
  value: string;
  inline?: boolean;
  onChange: (project: ui.Project) => void;
}) {
  return (
    <ChoiceField
      label="Project"
      inline={inline}
      search="Search projects"
      placeholder={projects.length ? "Choose a project" : "No local projects"}
      value={value}
      options={projects.map((p) => ({ value: p.id, label: p.name, wrapLabel: true }))}
      onChange={(id) => {
        const project = projects.find((p) => p.id === id);

        if (project) onChange(project);
      }}
    />
  );
}
