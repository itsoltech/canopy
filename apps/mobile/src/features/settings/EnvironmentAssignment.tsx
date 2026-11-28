import { SKILL_HARNESSES, HARNESS_NAMES, isHarness } from "@canopy/domain/harnesses";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { EnvironmentTags } from "./EnvironmentTags";
import { SettingsGroup, SettingChoice, SettingToggle } from "./SettingsGroup";
import { SettingAccess } from "./SettingAccess";

export function EnvironmentAssignment({
  value,
  workers,
  onChange,
}: {
  value?: ui.EnvironmentSelector;
  workers: ui.EnvironmentWorker[];
  onChange: (v: ui.EnvironmentSelector) => void;
}) {
  const selector = value ?? create(ui.EnvironmentSelectorSchema, { everyone: true });

  const change = (patch: Partial<ui.EnvironmentSelector>) =>
    onChange(create(ui.EnvironmentSelectorSchema, { ...selector, ...patch }));

  return (
    <SettingsGroup title="Assign computers">
      <SettingToggle
        title="All computers"
        description="Includes computers added later."
        value={selector.everyone}
        onChange={(everyone) => change({ everyone })}
      />
      {!selector.everyone && (
        <>
          <EnvironmentTags
            title="Include tags"
            tags={selector.tags}
            workers={workers}
            onChange={(tags) => change({ tags })}
          />
          {selector.tags.length > 1 && (
            <SettingChoice
              title="Tag matching"
              value={selector.matchAllTags ? "all" : "any"}
              options={[
                { value: "any", label: "Match any tag" },
                { value: "all", label: "Match every tag" },
              ]}
              onChange={(value) => change({ matchAllTags: value === "all" })}
            />
          )}
          <SettingAccess
            title="Specific computers"
            description="Chosen computers get it even without matching tags."
            noun="computers"
            allowAll={false}
            options={workers.map((w) => ({ id: w.workerId, name: w.name, online: w.online }))}
            ids={selector.workerIds}
            onChange={(next) => change({ workerIds: [...next.ids] })}
          />
        </>
      )}
      <EnvironmentTags
        title="Exclude tags"
        description="Exclusions always win, including for specific computers."
        tags={selector.excludeTags}
        workers={workers}
        onChange={(excludeTags) => change({ excludeTags })}
      />
    </SettingsGroup>
  );
}

export function EnvironmentDestinations({
  harnesses = SKILL_HARNESSES,
  value,
  workers,
  onChange,
}: {
  harnesses?: readonly string[];
  value: ui.LibrarySkill;
  workers: ui.EnvironmentWorker[];
  onChange: (v: ui.LibrarySkill) => void;
}) {
  const change = (patch: Partial<ui.LibrarySkill>) => onChange(create(ui.LibrarySkillSchema, { ...value, ...patch }));

  return (
    <>
      <SettingsGroup title="Destinations">
        {harnesses.map((harness) => (
          <SettingToggle
            key={harness}
            title={harness === "claude" ? "Claude Code" : isHarness(harness) ? HARNESS_NAMES[harness] : harness}
            value={value.harnesses.includes(harness)}
            onChange={(on) =>
              change({ harnesses: on ? [...value.harnesses, harness] : value.harnesses.filter((h) => h !== harness) })
            }
          />
        ))}
        <SettingToggle
          title="Canopy sessions"
          value={value.platformHome}
          onChange={(platformHome) => change({ platformHome })}
        />
        <SettingToggle
          title="Device CLI too"
          value={value.deviceHome}
          onChange={(deviceHome) => change({ deviceHome })}
        />
      </SettingsGroup>
      <EnvironmentAssignment value={value.selector} workers={workers} onChange={(selector) => change({ selector })} />
      <SettingsGroup title="Computer overrides">
        {workers.map((worker) => {
          const override = value.overrides.find((o) => o.workerId === worker.workerId);

          const update = (patch: Partial<ui.SkillMachineOverride>) =>
            change({
              overrides: [
                ...value.overrides.filter((o) => o.workerId !== worker.workerId),
                create(ui.SkillMachineOverrideSchema, {
                  ...create(ui.SkillMachineOverrideSchema, override),
                  workerId: worker.workerId,
                  ...patch,
                }),
              ],
            });

          return (
            <SettingsGroup key={worker.workerId} title={worker.name}>
              <SettingToggle
                title="Disabled on this computer"
                value={override?.disabled ?? false}
                onChange={(disabled) => update({ disabled })}
              />
              <SettingChoice
                title="Library version"
                value={String(override?.version ?? 0n)}
                options={[
                  { value: "0", label: "Use library version" },
                  ...value.versions.map((v) => ({ value: String(v), label: `Version ${v}` })),
                ]}
                onChange={(v) => update({ version: BigInt(v) })}
              />
            </SettingsGroup>
          );
        })}
      </SettingsGroup>
    </>
  );
}
