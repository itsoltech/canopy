import { ResetSetting } from "../settings/ResetSetting";
import { SettingChoice, SettingToggle } from "../settings/SettingsGroup";

type Choice = "inherit" | "on" | "off";

/**
 * Whether threads can start in project agent roles and delegate to them by name (as on the web). Settings → Threads
 * holds your default, off unless turned on; a project inherits it or turns roles on or off. Turning roles off keeps
 * their files and the threads that already use one.
 */
export function AgentRolesSetting({
  value,
  inherited,
  project = false,
  disabled,
  onChange,
}: {
  /** This level's setting; undefined inherits (a project) or means off (yours). */
  value: boolean | undefined;
  /** Your default, which a project without its own setting follows. */
  inherited: boolean;
  project?: boolean;
  disabled: boolean;
  onChange: (value: boolean | undefined) => void;
}) {
  const reset = (
    <ResetSetting
      label="Reset agent roles"
      changed={project ? value !== undefined : Boolean(value)}
      disabled={disabled}
      onReset={() => onChange(undefined)}
    />
  );

  if (!project)
    return (
      <SettingToggle
        title="Agent roles"
        description="New threads and @ mentions can use roles from a project's .agents/agents directory, unless the project overrides it."
        value={value ?? false}
        onChange={onChange}
        disabled={disabled}
        accessory={reset}
      />
    );

  return (
    <SettingChoice<Choice>
      title="Agent roles"
      description="New threads and @ mentions in this project can use its roles. Threads that already use a role keep it."
      disabled={disabled}
      value={value === undefined ? "inherit" : value ? "on" : "off"}
      onChange={(choice) => onChange(choice === "inherit" ? undefined : choice === "on")}
      accessory={reset}
      options={[
        { value: "inherit", label: `Use my default (${inherited ? "on" : "off"})` },
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ]}
    />
  );
}
