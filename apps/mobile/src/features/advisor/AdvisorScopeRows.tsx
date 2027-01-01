import { useMemo, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { advisorCopy, scopeIncludes, toggleScope, unknownScopeIds, type AdvisorScope } from "@canopy/ui/advisor";
import { useOverview } from "../../state/overview";
import { PickerSheet } from "../../ui/Picker";
import { SettingChoice, SettingSelectRow } from "../settings/SettingsGroup";
import { ResetSetting } from "../settings/ResetSetting";

/** Same membership, whatever the order of IDs. */
function sameScope(a: AdvisorScope, b: AdvisorScope): boolean {
  const ids = new Set(a.projectIds);

  return (
    a.noProject === b.noProject && ids.size === new Set(b.projectIds).size && b.projectIds.every((id) => ids.has(id))
  );
}

const NO_PROJECT = "\u0000no-project";
const UNKNOWN = "\u0000unknown:";

/**
 * Where your advisor applies (Settings → Threads; web: AdvisorScopeRow): all projects, or the selected ones. The
 * checklist edits a local copy and saves it once when it closes, so quick taps make one coherent write.
 */
export function AdvisorScopeRows({
  value,
  disabled,
  onChange,
}: {
  value: ui.AdvisorProjects | undefined;
  disabled?: boolean;
  /** Undefined = all projects. */
  onChange: (next: ui.AdvisorProjects | undefined) => void;
}) {
  const { projectChoices } = useOverview();
  const [draft, setDraft] = useState<AdvisorScope>();
  // The selection when the checklist opened: a sync while it is open must not be overwritten by an unedited close.
  const [initial, setInitial] = useState<AdvisorScope>();

  const projects = useMemo(
    () =>
      projectChoices.filter(
        (p) => p.kind !== "scratch" && (!p.archivedAt || p.projectIds.some((id) => value?.projectIds.includes(id))),
      ),
    [projectChoices, value],
  );

  const shown = draft ?? value;
  const unknown = shown ? unknownScopeIds(shown, projects) : [];

  const count = shown
    ? projects.filter((p) => scopeIncludes(shown, p)).length + unknown.length + Number(shown.noProject)
    : 0;

  function toggle(key: string) {
    if (!draft) return;

    if (key === NO_PROJECT) return setDraft({ ...draft, noProject: !draft.noProject });

    if (key.startsWith(UNKNOWN)) {
      const id = key.slice(UNKNOWN.length);

      return setDraft({ ...draft, projectIds: draft.projectIds.filter((other) => other !== id) });
    }

    const project = projects.find((p) => p.id === key);

    if (project) setDraft(toggleScope(draft, project, !scopeIncludes(draft, project)));
  }

  // Saves only an edited selection: closing unchanged (or after undoing a toggle) writes nothing.
  function close() {
    if (draft && initial && !sameScope(draft, initial))
      onChange(create(ui.AdvisorProjectsSchema, { projectIds: [...draft.projectIds], noProject: draft.noProject }));
    setDraft(undefined);
    setInitial(undefined);
  }

  const checked = shown
    ? [
        ...(shown.noProject ? [NO_PROJECT] : []),
        ...projects.filter((p) => scopeIncludes(shown, p)).map((p) => p.id),
        ...unknown.map((id) => UNKNOWN + id),
      ]
    : [];

  return (
    <>
      <SettingChoice
        title={advisorCopy.scopeRowTitle}
        description={advisorCopy.scopeHint}
        accessory={
          <ResetSetting
            label="Reset advisor projects to all projects"
            changed={value !== undefined}
            disabled={disabled}
            onReset={() => onChange(undefined)}
          />
        }
        disabled={disabled}
        value={value ? "selected" : "all"}
        onChange={(mode) => onChange(mode === "all" ? undefined : (value ?? create(ui.AdvisorProjectsSchema)))}
        options={[
          { value: "all", label: advisorCopy.scopeAll },
          { value: "selected", label: advisorCopy.scopeSelected },
        ]}
      />
      {shown && (
        <SettingSelectRow
          title={advisorCopy.scopeSelected}
          description={count ? undefined : advisorCopy.scopeEmpty}
          value={count ? `${count} selected` : advisorCopy.scopeChoose}
          expanded={!!draft}
          disabled={disabled}
          onPress={() => {
            const opened = { projectIds: [...shown.projectIds], noProject: shown.noProject };
            setInitial(opened);
            setDraft(opened);
          }}
        >
          <PickerSheet
            title={advisorCopy.scopeTitle}
            visible={!!draft}
            onClose={close}
            search={advisorCopy.scopeSearch}
            selected={checked}
            onSelect={toggle}
            sections={[
              {
                options: [
                  { value: NO_PROJECT, label: advisorCopy.scopeNone, description: "Threads started outside a project" },
                  ...projects.map((p) => ({ value: p.id, label: p.name, keywords: p.aliases.join(" ") })),
                  ...unknown.map((id) => ({ value: UNKNOWN + id, label: advisorCopy.scopeUnavailable })),
                ],
              },
            ]}
          />
        </SettingSelectRow>
      )}
    </>
  );
}
