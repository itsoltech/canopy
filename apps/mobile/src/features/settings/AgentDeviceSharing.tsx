import { AgentTool, type ui } from "@canopy/contracts";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  changeDeviceSharing,
  canEditDeviceSharing,
  deviceDescription,
  sharingChoices,
  type DeviceSharingChoice,
  type ToolWorker,
} from "@canopy/domain/agent-tool-settings";
import { Code, ConnectError } from "@connectrpc/connect";
import { Text, View } from "react-native";
import { useOverview } from "../../state/overview";
import { Checkbox } from "../../ui/Checkbox";
import { Notice } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { SettingsGroupHeader } from "./SettingsGroup";
import { useSettingsAction } from "./resource";

export function AgentDeviceSharing({
  entry,
  item,
  busy,
}: {
  entry: ToolWorker;
  item: ui.WorkerAgentTool;
  busy: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const overview = useOverview();

  const action = useSettingsAction({
    reload: overview.reload,
    error: "",
    describeFailure: (error) =>
      ConnectError.from(error).code === Code.Aborted
        ? "Sharing changed on another device. Review the current choices and try again."
        : undefined,
  });

  const inventory = item.tool?.deviceInventory;
  const editable = canEditDeviceSharing(entry, item);
  const choices = sharingChoices(item, overview.projects);

  if (!inventory && !editable) return null;

  function option(choice: DeviceSharingChoice, detail?: string) {
    return (
      <Checkbox
        key={choice.id}
        label={choice.label}
        description={detail}
        checked={choice.checked}
        disabled={
          busy ||
          action.busy ||
          !overview.loaded ||
          (!choice.checked && (!entry.worker.online || !item.remoteDeviceSupported))
        }
        onChange={(checked) =>
          void action.run((api) =>
            api.setAgentToolEnabled({
              workerId: entry.worker.id,
              tool: AgentTool.DEVICE,
              enabled: item.enabled,
              deviceSharing: changeDeviceSharing(item, choice, checked),
              expectedRevision: item.sharingRevision,
            }),
          )
        }
      />
    );
  }

  return (
    <SettingsDisclosure
      title={editable ? "Devices and sharing" : "Device inventory"}
      viewKey={`agent-device-sharing:${entry.worker.id}`}
    >
      <View style={{ gap: 12 }}>
        {editable && <SettingsGroupHeader title="Device inventory" />}
        {inventory?.checkedAt && (
          <Text style={[type.meta, { color: c.muted }]}>
            Last checked {timestampDate(inventory.checkedAt).toLocaleString()}
          </Text>
        )}
        {inventory?.devices.map((device) => (
          <View key={`${device.platform}/${device.id}`}>
            <Text style={[type.body, { color: c.text }]}>{device.name || device.id}</Text>
            <Text style={[type.meta, { color: c.muted }]}>{deviceDescription(device)}</Text>
          </View>
        ))}
        {!inventory?.devices.length && (
          <Text style={[type.meta, { color: c.muted }]}>
            {inventory?.checkedAt ? "No devices found." : "Inventory unavailable."} Use Check tools to refresh the list.
          </Text>
        )}
        {!!inventory?.detail && (
          <SettingsDisclosure title="Show inventory details">
            <Text selectable style={[type.meta, { color: c.muted }]}>
              {inventory.detail}
            </Text>
          </SettingsDisclosure>
        )}
        {editable && (
          <>
            {!item.enabled && (
              <Text style={[type.meta, { color: c.muted }]}>
                Enable Agent Device on this worker to share its devices.
              </Text>
            )}
            <SettingsGroupHeader
              title="Share with projects"
              description="Agents in these projects can use this worker’s emulators and simulators from other workers."
            />
            <View>{choices.projects.map((choice) => option(choice))}</View>
            {choices.physical.length > 0 && (
              <>
                <SettingsGroupHeader
                  title="Share physical devices"
                  description="Choose the physical devices these projects can use."
                />
                <View>
                  {choices.physical.map((choice) => option(choice, choice.label === choice.id ? undefined : choice.id))}
                </View>
              </>
            )}
            {action.error || action.inlineError ? <Notice error>{action.inlineError || action.error}</Notice> : null}
          </>
        )}
      </View>
    </SettingsDisclosure>
  );
}
