import type { bots } from "@canopy/contracts";
import { Field, Notice } from "../../ui/components";
import { BotAppearanceSettings } from "./BotAppearanceSettings";
import { BotModelSettings } from "./BotModelSettings";
import { BotPermissionSettings } from "./BotPermissionSettings";
import { BotProjectAccess } from "./BotProjectAccess";

export function BotSettingsFields({
  bot,
  config,
  onChange,
  initialProjectScope,
  projectAccessDisabled,
  selectedRule,
  disabled,
  modelDisabled,
  draftError,
}: {
  bot: bots.Bot;
  config: bots.BotConfiguration;
  onChange: (config: bots.BotConfiguration) => void;
  initialProjectScope?: bots.BotProjectScope | undefined;
  projectAccessDisabled: boolean;
  selectedRule: string;
  disabled: boolean;
  modelDisabled: boolean;
  draftError?: string;
}) {
  return (
    <>
      <Field
        label="Name"
        value={config.name}
        editable={!disabled}
        onChangeText={(name) => onChange({ ...config, name })}
        maxLength={80}
      />
      <Field
        label="Standing instructions"
        value={config.instructions}
        editable={!disabled}
        onChangeText={(instructions) => onChange({ ...config, instructions })}
        multiline
        maxLength={32000}
      />
      <BotAppearanceSettings id={bot.id} config={config} onChange={onChange} disabled={disabled} />
      <BotModelSettings bot={bot} config={config} onChange={onChange} disabled={modelDisabled} />
      {config.name.trim() && draftError ? <Notice error>{draftError}</Notice> : null}
      <BotPermissionSettings
        botId={bot.id}
        selectedRule={selectedRule}
        config={config}
        onChange={onChange}
        disabled={disabled}
        projectAccess={
          <BotProjectAccess
            nodeId={bot.nodeId}
            initial={initialProjectScope}
            value={config.projectScope}
            disabled={projectAccessDisabled}
            onChange={(projectScope) => onChange({ ...config, projectScope })}
          />
        }
      />
    </>
  );
}
