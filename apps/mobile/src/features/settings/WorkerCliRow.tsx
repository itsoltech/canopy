import { Text } from "react-native";
import type { ui } from "@canopy/contracts";
import {
  cliInstalled,
  installedCliVersion,
  cliIsCurrent,
  cliInstallRequest,
  cliLabel,
  cliProduct,
  cliRowKey,
  cliVersion,
  methodLabel,
} from "@canopy/domain/release/cli-updates";
import { Button } from "../../ui/components";
import { agentToolIcons } from "@canopy/ui/provider-icons";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { styles, useColors, useTypography } from "../../ui/theme";
import { SettingsRow } from "./SettingsGroup";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { CliProblem } from "./CliProblem";
import type { useCliActions } from "./useCliActions";

export function WorkerCliRow({
  worker,
  item,
  actions,
  disabled,
  quick = false,
  individualOnly = false,
}: {
  worker: ui.Worker;
  item: ui.WorkerCliTool;
  actions: ReturnType<typeof useCliActions>;
  disabled: boolean;
  quick?: boolean;
  individualOnly?: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const tool = item.tool;

  if (!tool) return null;
  const icon = !tool.provider && agentToolIcons.get(tool.toolId);
  const installing = tool.install?.state === "running";
  const manual = !item.action && tool.manualCommand;
  const key = cliRowKey(worker.id, tool);
  const label = cliLabel(tool.provider, tool.label);
  const result = actions.outcomes[key];
  const target = item.latest?.version && cliVersion(tool.agentId, item.latest.version);
  const version = installedCliVersion(tool);
  const failed = tool.install?.state === "failed";
  const verb = item.action === "install" ? "Install" : "Update";

  return (
    <SettingsRow
      inlineControl="wrap"
      title={label}
      leading={
        icon ? (
          <Icon name={icon} size={18} />
        ) : (
          <ProviderIcon provider={tool.provider} agentId={tool.agentId} size={18} />
        )
      }
      description={[
        quick && worker.name,
        cliProduct(tool),
        cliInstalled(tool) && methodLabel(tool.method),
        individualOnly && "Update individually",
        item.updateAvailable && target ? `${version} → ${target}` : version,
        installing && (cliInstalled(tool) ? "Updating…" : "Installing…"),
        !quick && !failed && !installing && cliIsCurrent(item) && "Up to date",
        failed && !tool.install?.error && "Install failed. Check this CLI on the worker.",
        !quick && tool.path,
        !quick && tool.detail,
        item.managedBy && `Managed by ${item.managedBy}`,
        item.blockedReason,
      ]
        .filter(Boolean)
        .join(" · ")}
      control={
        item.action ? (
          <Button
            title={verb}
            label={`${verb} ${label} on ${worker.name}`}
            disabled={disabled || !cliInstallRequest(worker, item)}
            busy={installing || !!result?.busy}
            onPress={() => void actions.install(worker, item)}
          />
        ) : undefined
      }
    >
      <CliProblem message="Could not start the installer. Check this CLI and retry." detail={result?.detail} />
      <CliProblem
        message="Could not read the installed version. Check the command on this worker."
        detail={tool.versionError}
      />
      <CliProblem message="Could not check the latest version. Try checking again." detail={item.latest?.error} />
      <CliProblem
        message="Installation failed. Review the details and retry."
        detail={failed ? tool.install?.error : undefined}
      />
      {!quick && manual ? (
        <Text
          selectable
          accessibilityLabel="Run on this computer"
          style={[type.mono, { padding: 8, borderRadius: 6, color: c.text, backgroundColor: c.inset }]}
        >
          {manual}
        </Text>
      ) : null}
      {!quick && !!tool.alternatives.length && (
        <SettingsDisclosure viewKey={`cli-copies:${key}`} title={`Other copies (${tool.alternatives.length})`}>
          {tool.alternatives.map((alternative) => (
            <Text key={alternative.path} selectable style={[styles.workMeta, { color: c.muted }]}>
              {alternative.path}
              {alternative.version ? ` · ${alternative.version}` : ""}
            </Text>
          ))}
        </SettingsDisclosure>
      )}
      {!quick && !!item.log.length && (
        <SettingsDisclosure
          viewKey={`cli-log:${key}`}
          title={installing ? "Installer output" : "Last installer output"}
          initiallyOpen={installing}
        >
          <Text selectable style={[styles.workMeta, { color: c.muted }]}>
            {item.log.join("\n")}
          </Text>
        </SettingsDisclosure>
      )}
    </SettingsRow>
  );
}
