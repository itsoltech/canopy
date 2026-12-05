import type { bots } from "@canopy/contracts";
import { modelDisplayName } from "@canopy/domain/model-name";
import { Field } from "../../ui/components";
import { BotFormSection } from "./BotFormSection";
import { BotModelSettings } from "./BotModelSettings";
import { BotPermissionSettings } from "./BotPermissionSettings";
import { BotProjectAccess } from "./BotProjectAccess";

export function BotSettingsFields({
  bot,
  config,
  onChange,
  initialProjectScope,
  actionsDisabled,
  disabled,
  modelDisabled,
}: {
  bot: bots.Bot;
  config: bots.BotConfiguration;
  onChange: (config: bots.BotConfiguration) => void;
  initialProjectScope: bots.BotProjectScope | undefined;
  actionsDisabled: boolean;
  disabled: boolean;
  modelDisabled: boolean;
}) {
  return (
    <>
      <BotFormSection
        title="Model and worker"
        detail={modelDisplayName(config.model)}
        initiallyOpen={!config.model || !config.provider}
        disabled={disabled}
      >
        <BotModelSettings bot={bot} config={config} onChange={onChange} disabled={modelDisabled} />
      </BotFormSection>
      <BotFormSection title="Standing instructions" disabled={disabled}>
        <Field
          label="Standing instructions"
          hideLabel
          value={config.instructions}
          editable={!disabled}
          onChangeText={(instructions) => onChange({ ...config, instructions })}
          multiline
          returnKeyType="default"
          maxLength={32000}
          style={{ minHeight: 96, maxHeight: 176, textAlignVertical: "top" }}
        />
      </BotFormSection>
      <BotFormSection title="Permissions" disabled={disabled}>
        <BotPermissionSettings
          config={config}
          onChange={onChange}
          disabled={disabled}
          projectAccess={
            <BotProjectAccess
              nodeId={bot.nodeId}
              initial={initialProjectScope}
              value={config.projectScope}
              disabled={actionsDisabled}
              onChange={(projectScope) => onChange({ ...config, projectScope })}
            />
          }
        />
      </BotFormSection>
    </>
  );
}
