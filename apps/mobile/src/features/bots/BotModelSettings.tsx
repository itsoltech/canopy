import { selectBotModel } from "./bot-creation-models";
import { useState } from "react";
import { View } from "react-native";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import { Provider, type bots, type ui } from "@canopy/contracts";
import { splitId, nodeRef } from "@canopy/domain/computers";
import { useOverview } from "../../state/overview";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { PickerAnchorContext, usePickerAnchor } from "../../ui/PickerPopover";
import { useModelCatalog, modelSections, type ModelChoice, type ModelSection } from "../models/catalog";
import { ModelPickerSheet, EffortPickerSheet } from "../models/ModelPicker";
import { SpeedIcon, SpeedPickerSheet, effectiveSpeed, speedLabel } from "../models/SpeedPicker";
import { useWorkerOptions } from "../computers/worker-options";
import { ProviderIcon } from "../../ui/ProviderIcon";

export function BotModelSettings({
  bot,
  config,
  onChange,
  disabled,
}: {
  bot: bots.Bot;
  config: bots.BotConfiguration;
  onChange: (c: bots.BotConfiguration) => void;
  disabled: boolean;
}) {
  const { workers } = useOverview();
  const homeWorkers = workers.filter((w) => splitId(w.id).node === (bot.nodeId ? nodeRef(bot.nodeId) : undefined));
  const automaticWorker = homeWorkers.find((w) => w.online);
  const worker = config.workerId ? homeWorkers.find((w) => w.id === config.workerId) : automaticWorker;

  const catalog = useModelCatalog(worker?.id);
  const sections = modelSections(worker, catalog).filter((section) => supportsIsolatedRuns(section.provider));

  return <BotModelFields {...{ config, onChange, disabled, sections, homeWorkers }} />;
}

export function BotModelFields({
  config,
  onChange,
  disabled,
  sections,
  homeWorkers,
  creating = false,
}: {
  config: bots.BotConfiguration;
  onChange: (config: bots.BotConfiguration) => void;
  disabled: boolean;
  sections: ModelSection[];
  homeWorkers: ui.Worker[];
  creating?: boolean;
}) {
  const workerOptions = useWorkerOptions();
  const [picker, setPicker] = useState<"worker" | "model">();
  const workerAnchor = usePickerAnchor();
  const modelAnchor = usePickerAnchor();
  const worker = homeWorkers.find((item) => item.id === config.workerId);

  const choice = sections
    .flatMap((s) => s.choices)
    .find(
      (m) =>
        m.provider === config.provider &&
        (m.profileId || "native") === config.providerInstance &&
        m.model === config.model,
    );

  const workerField = (
    <SelectField
      ref={workerAnchor}
      label="Runs on"
      value={config.workerId ? worker?.name || "Worker unavailable" : "Automatic"}
      disabled={disabled}
      expanded={picker === "worker"}
      onPress={() => setPicker("worker")}
    />
  );

  const modelField = (
    <SelectField
      ref={modelAnchor}
      label="Model"
      value={choice?.name || config.model || (creating ? "Choose a model" : "Default model")}
      leading={creating && config.provider ? <ProviderIcon provider={config.provider} size={18} /> : undefined}
      disabled={disabled}
      expanded={picker === "model"}
      onPress={() => setPicker("model")}
    />
  );

  return (
    <View style={{ gap: 12 }}>
      {workerField}
      {modelField}
      <BotTuningFields config={config} choice={choice} disabled={disabled} onChange={onChange} />
      <PickerSheet
        anchor={workerAnchor}
        title="Runs on"
        visible={picker === "worker"}
        onClose={() => setPicker(undefined)}
        value={config.workerId}
        sections={[
          {
            options: [{ value: "", label: "Automatic", badge: undefined }, ...workerOptions(homeWorkers)],
          },
        ]}
        onSelect={(workerId) => onChange(workerConfiguration(config, workerId, creating))}
      />
      <PickerAnchorContext value={modelAnchor}>
        <ModelPickerSheet
          visible={picker === "model"}
          onClose={() => setPicker(undefined)}
          sections={sections}
          value={choice?.key}
          onSelect={(m) => onChange(selectBotModel(config, m))}
        />
      </PickerAnchorContext>
    </View>
  );
}

function workerConfiguration(config: bots.BotConfiguration, workerId: string, creating: boolean) {
  if (!creating) return { ...config, workerId, serviceTier: "" };

  if (config.workerId === workerId) return config;

  return {
    ...config,
    workerId,
    provider: Provider.UNSPECIFIED,
    providerInstance: "native",
    model: "",
    effort: "",
    serviceTier: "",
  };
}

function BotTuningFields({
  config,
  choice,
  disabled,
  onChange,
}: {
  config: bots.BotConfiguration;
  choice: ModelChoice | undefined;
  disabled: boolean;
  onChange: (config: bots.BotConfiguration) => void;
}) {
  const [picker, setPicker] = useState<"effort" | "speed">();
  const effortAnchor = usePickerAnchor();
  const speedAnchor = usePickerAnchor();

  return (
    <>
      <SelectField
        ref={effortAnchor}
        label="Reasoning effort"
        value={config.effort || "Default"}
        disabled={disabled || !choice?.efforts.length}
        expanded={picker === "effort"}
        onPress={() => setPicker("effort")}
      />
      {choice?.serviceTiers.length || config.serviceTier ? (
        <SelectField
          ref={speedAnchor}
          label="Speed"
          value={speedLabel(choice, config.serviceTier)}
          leading={<SpeedIcon value={effectiveSpeed(choice, config.serviceTier)} />}
          disabled={disabled}
          expanded={picker === "speed"}
          onPress={() => setPicker("speed")}
        />
      ) : null}
      <PickerAnchorContext value={speedAnchor}>
        <SpeedPickerSheet
          visible={picker === "speed"}
          onClose={() => setPicker(undefined)}
          choice={choice}
          value={config.serviceTier}
          onSelect={(serviceTier) => onChange({ ...config, serviceTier })}
        />
      </PickerAnchorContext>
      <PickerAnchorContext value={effortAnchor}>
        <EffortPickerSheet
          visible={picker === "effort"}
          onClose={() => setPicker(undefined)}
          choice={choice}
          value={config.effort}
          onSelect={(effort) => onChange({ ...config, effort })}
        />
      </PickerAnchorContext>
    </>
  );
}
