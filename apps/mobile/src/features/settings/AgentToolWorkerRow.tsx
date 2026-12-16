import { AgentTool, type ui } from "@canopy/contracts";
import { agentToolUpdate } from "@canopy/domain/release/agent-tools";
import { workerStatusLabel } from "@canopy/domain/worker-choices";
import { workerTool, type ToolWorker } from "@canopy/domain/agent-tool-settings";
import { Text } from "react-native";
import { useOverviewStream } from "../../state/overview-bus";
import { Button } from "../../ui/components";
import { Switch } from "../../ui/Switch";
import { useColors, useTypography } from "../../ui/theme";
import { SettingsRow, SettingToggle } from "./SettingsGroup";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { AgentDeviceSharing } from "./AgentDeviceSharing";

export type AgentToolAccess = Pick<ui.SetAgentToolEnabledRequest, "enabled" | "allowLockedUse" | "allowPhysicalInput">;

function installStatus(item: ui.WorkerAgentTool | undefined) {
  const info = item?.tool;

  if (!info) return "Not checked";

  if (info.install?.state === "running") return "Installing…";

  if (info.install?.state === "failed") return "Install failed";

  if (item?.action === "update") return "Update available";

  if (info.ready) return "Ready";

  return info.installed ? "Needs setup" : "Not installed";
}

export function AgentToolWorkerRow({
  entry,
  tool,
  name,
  busy,
  onAccessChange,
  onInstall,
}: {
  entry: ToolWorker;
  tool: AgentTool;
  name: string;
  busy: boolean;
  onAccessChange: (access: AgentToolAccess) => void;
  onInstall: (version: string) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const { connection } = useOverviewStream();
  const { worker, computer, readOnly } = entry;
  const item = workerTool(worker, tool);
  const info = item?.tool;
  const running = info?.install?.state === "running";
  const failed = !info?.ready && info?.install?.state === "failed";
  const details = [info?.detail, info?.path, ...(item?.log ?? []), info?.install?.error].filter(Boolean).join("\n");
  const disabled = busy || !item || !!readOnly;
  const desktopDisabled = disabled || connection !== "live" || !item?.enabled;

  const target = info && item?.action === "update" ? agentToolUpdate(info, item.latest) : "";

  const status = [
    workerStatusLabel(worker, computer),
    !worker.online && "Offline",
    installStatus(item),
    target ? `${info?.version} → ${target}` : info?.version,
  ]
    .filter(Boolean)
    .join(" · ");

  const reason =
    readOnly || (!worker.online ? "Connect this worker to enable access or install tools." : "") || item?.blockedReason;

  const installLabel =
    item?.action === "update"
      ? "Update tool"
      : failed
        ? "Retry install"
        : info?.installed
          ? "Repair tool"
          : "Install tool";

  return (
    <SettingsRow
      title={worker.name}
      description={status}
      inlineControl
      control={
        <Switch
          size="sm"
          label={`Use ${name} on ${worker.name}`}
          value={!!item?.enabled}
          disabled={disabled || (!worker.online && !item?.enabled)}
          onChange={(enabled) => onAccessChange({ enabled })}
        />
      }
    >
      {reason ? <Text style={[type.meta, { color: c.muted }]}>{reason}</Text> : null}
      {(item?.action || running) && !readOnly ? (
        <Button
          size="sm"
          title={installLabel}
          busy={running}
          disabled={disabled || !worker.online || !!item?.blockedReason}
          onPress={() => onInstall(target)}
        />
      ) : null}
      {tool === AgentTool.DESKTOP && item?.allowPhysicalInput !== undefined && (
        <SettingToggle
          title="Allow physical input"
          description="In later turns, Agent Desktop can move the pointer, change window focus and send keystrokes on this worker."
          value={item.allowPhysicalInput}
          disabled={desktopDisabled || (!worker.online && !item.allowPhysicalInput)}
          onChange={(allowPhysicalInput) => onAccessChange({ enabled: item.enabled, allowPhysicalInput })}
        />
      )}
      {tool === AgentTool.DESKTOP && item?.allowLockedUse !== undefined && (
        <SettingToggle
          title="Allow use while locked"
          description="Agents can use supported apps you leave open on this Mac."
          value={item.allowLockedUse}
          disabled={desktopDisabled || (!worker.online && !item.allowLockedUse)}
          onChange={(allowLockedUse) => onAccessChange({ enabled: item.enabled, allowLockedUse })}
        />
      )}
      {tool === AgentTool.DEVICE && item && <AgentDeviceSharing entry={entry} item={item} busy={busy} />}
      {details ? (
        <SettingsDisclosure
          viewKey={`agent-tool:${tool}:${worker.id}`}
          title={item?.log.length || info?.install?.error ? "Show install log" : "Show tool details"}
        >
          <Text selectable style={[type.mono, { color: c.soft }]}>
            {details}
          </Text>
        </SettingsDisclosure>
      ) : null}
    </SettingsRow>
  );
}
