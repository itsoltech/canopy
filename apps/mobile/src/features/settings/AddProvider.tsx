import { useState } from "react";
import { Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
import { ACP_AGENT_PRESETS } from "@canopy/domain/acp-agents";
import { argumentRows, type AcpCommand } from "@canopy/ui/acp-agent";
import { AcpRegistry } from "./AcpRegistry";
import { Button, Notice } from "../../ui/components";
import { providerName } from "../models/catalog";
import { ProviderConfiguration, ProviderIdentity } from "./ProviderForm";
import { SettingChoice, SettingOptions, SettingsActions, SettingsGroup } from "./SettingsGroup";
import { ResourceState } from "./resource";
import { useProviderForm } from "./useProviderForm";

const agents = [Provider.CODEX, Provider.CLAUDE, Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP].map((value) => ({
  value,
  label: providerName(value),
}));

interface AddProviderProps {
  initialWorkerId: string;
  instances: ui.ProviderInstance[];
  onSaved: (instance?: ui.ProviderInstance) => void;
}

function useAddProvider({ initialWorkerId, instances, onSaved }: AddProviderProps) {
  const [harness, setHarness] = useState(Provider.CODEX);
  const [step, setStep] = useState(0);
  const draft = useProviderForm({ harness, initialWorkerId, onSaved });
  const [source, setSource] = useState("custom");
  const [installedWorker, setInstalledWorker] = useState("");
  const acp = harness === Provider.ACP;

  function fillCommand(command?: AcpCommand) {
    setInstalledWorker(command?.workerId ?? "");
    draft.setId(undefined);
    draft.setLabel(command?.name ?? "");
    draft.setRuntime({
      binaryPath: command?.command ?? "",
      launchArgs: "",
      homePath: "",
      shadowHomePath: "",
      ownLogin: false,
      userConfiguration: undefined,
    });
    draft.setAcpArgs(argumentRows(command?.args ?? []));
    draft.setEnv(
      (command?.env ?? []).map(({ name, value }, key) => ({
        key,
        name,
        value,
        storedName: undefined,
        secret: false,
        keep: false,
      })),
    );
    draft.setAll(false);
    draft.setWorkers(
      command?.workerId
        ? [command.workerId]
        : draft.ownedWorkers.some((w) => w.id === initialWorkerId)
          ? [initialWorkerId]
          : [],
    );

    if (command?.workerId) setStep(1);
  }

  const conflict = instances.some((instance) => instance.harness === harness && instance.id === draft.id);

  const idProblem = !draft.id
    ? ""
    : draft.id === "native"
      ? "Choose another instance ID. “native” is reserved."
      : !draft.validId
        ? "Start with a letter or number. Use up to 63 lowercase letters, numbers, dashes or underscores."
        : conflict
          ? "This agent already has an instance with this ID."
          : "";

  const canAdvance = step === 0 || (!!draft.label.trim() && !!draft.id && !idProblem);

  function chooseHarness(value: Provider) {
    if (value === harness) return;
    setHarness(value);

    if (value === Provider.ACP || acp) {
      setSource("custom");
      fillCommand();
      draft.setKind(
        value === Provider.ACP || value === Provider.ANTIGRAVITY
          ? ProviderProfileKind.NATIVE
          : ProviderProfileKind.CLIPROXYAPI,
      );

      if (value !== Provider.ACP) {
        draft.setAll(!initialWorkerId);
        draft.setWorkers(initialWorkerId ? [initialWorkerId] : []);
      }

      draft.setProxy("");
      draft.settings.change(undefined);

      return;
    }

    draft.setRuntime({
      ...draft.runtime,
      userConfiguration: undefined,
      ownLogin: false,
      ...(value === Provider.ANTIGRAVITY && { homePath: "", launchArgs: "" }),
    });

    if (value === Provider.ANTIGRAVITY) draft.setKind(ProviderProfileKind.NATIVE);
    draft.setProxy("");
    draft.settings.change(undefined);
  }

  return {
    step,
    setStep,
    draft,
    source,
    setSource,
    harness,
    chooseHarness,
    acp,
    fillCommand,
    installedWorker,
    idProblem,
    canAdvance,
  };
}

export function AddProvider(props: AddProviderProps) {
  const { initialWorkerId, onSaved } = props;

  const {
    step,
    setStep,
    draft,
    source,
    setSource,
    harness,
    chooseHarness,
    acp,
    fillCommand,
    installedWorker,
    idProblem,
    canAdvance,
  } = useAddProvider(props);

  return (
    <ResourceState resource={draft.resource}>
      {step === 0 ? (
        <SettingsGroup title="Provider">
          <SettingOptions title="Agent" value={harness} options={agents} onChange={chooseHarness} />
          {acp && (
            <SettingChoice
              title="Agent command"
              description="Choose an installed agent or install one from the registry."
              value={source}
              options={[
                { value: "custom", label: "Custom command" },
                ...ACP_AGENT_PRESETS.map((p) => ({ value: p.id, label: p.name })),
                { value: "registry", label: "Install from registry…" },
              ]}
              onChange={(id) => {
                if (id !== source) {
                  setSource(id);
                  fillCommand(ACP_AGENT_PRESETS.find((p) => p.id === id));
                }
              }}
            />
          )}
          {acp && source === "registry" && (
            <AcpRegistry workers={draft.ownedWorkers} scope={initialWorkerId} onInstalled={fillCommand} />
          )}
        </SettingsGroup>
      ) : step === 1 ? (
        <>
          <ProviderIdentity draft={draft} />
          {!!idProblem && <Notice error>{idProblem}</Notice>}
        </>
      ) : (
        <ProviderConfiguration draft={draft} harness={harness} pinnedWorker={!!installedWorker} onSaved={onSaved} />
      )}
      <SettingsActions>
        {step > 0 && <Button title="Back" disabled={draft.resource.busy} onPress={() => setStep(step - 1)} />}
        {step < 2 ? (
          (step !== 0 || !acp || source !== "registry" || installedWorker) && (
            <Button title="Continue" variant="primary" disabled={!canAdvance} onPress={() => setStep(step + 1)} />
          )
        ) : (
          <Button
            title="Add instance"
            variant="primary"
            disabled={!draft.ready || !!idProblem}
            busy={draft.resource.busy}
            onPress={() => void draft.save()}
          />
        )}
      </SettingsActions>
    </ResourceState>
  );
}
