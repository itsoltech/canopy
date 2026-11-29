import { useState } from "react";
import { Provider, type ui } from "@canopy/contracts";
import { ACP_AGENT_PRESETS } from "@canopy/domain/acp-agents";
import type { AcpCommand } from "@canopy/ui/acp-agent";
import { Button, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { AcpRegistry } from "./AcpRegistry";
import { SettingChoice } from "./SettingsGroup";

export function AcpCommandPicker({
  source,
  workers,
  scope,
  onSource,
  onCommand,
}: {
  source: string;
  workers: readonly ui.Worker[];
  scope: string;
  onSource: (source: string) => void;
  onCommand: (command?: AcpCommand) => void;
}) {
  const [installPreset, setInstallPreset] = useState(false);
  const preset = ACP_AGENT_PRESETS.find((agent) => agent.id === source);

  const options = [
    { value: "custom", label: "Custom command" },
    ...ACP_AGENT_PRESETS.map((agent) => ({ value: agent.id, label: agent.name })),
    { value: "registry", label: "Browse agents" },
  ];

  return (
    <>
      <SettingChoice
        title="Agent command"
        description="Choose an agent to install or use a command on your worker."
        value={source}
        options={options.map((o) => ({
          ...o,
          leading:
            o.value === "registry" ? (
              <Icon name="magnifying-glass" size={18} />
            ) : (
              <ProviderIcon provider={Provider.ACP} agentId={o.value} size={18} />
            ),
        }))}
        onChange={(id) => {
          if (id === source) return;
          setInstallPreset(false);
          onSource(id);
          onCommand(ACP_AGENT_PRESETS.find((agent) => agent.id === id));
        }}
      />
      {preset?.help && <Notice>{preset.help}</Notice>}
      {!!preset?.registryIds.length && !installPreset && (
        <Button title="Install on worker" onPress={() => setInstallPreset(true)} />
      )}
      {(source === "registry" || installPreset) && (
        <AcpRegistry key={source} workers={workers} scope={scope} preset={preset} onInstalled={onCommand} />
      )}
    </>
  );
}
