import { AgentTool, type DeviceInventory, type ui } from "@canopy/contracts";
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
import { Switch } from "../../ui/Switch";
import { useColors, useTypography } from "../../ui/theme";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { SettingsGroupHeader, SettingsRow } from "./SettingsGroup";
import { useSettingsAction } from "./resource";

function Inventory({ inventory }: { inventory: DeviceInventory | undefined }) {
  const c = useColors();
  const type = useTypography();

  return (
    <>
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
    </>
  );
}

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
  const { allProjects, projects, physical } = sharingChoices(item, overview.projects);

  if (!inventory && !editable) return null;

  const disabled = (choice: DeviceSharingChoice) =>
    busy ||
    action.busy ||
    !overview.loaded ||
    (!choice.checked && (!entry.worker.online || !item.remoteDeviceSupported));

  const save = (choice: DeviceSharingChoice, checked: boolean) =>
    void action.run((api) =>
      api.setAgentToolEnabled({
        workerId: entry.worker.id,
        tool: AgentTool.DEVICE,
        enabled: item.enabled,
        deviceSharing: changeDeviceSharing(item, choice, checked),
        expectedRevision: item.sharingRevision,
      }),
    );

  function option(choice: DeviceSharingChoice, detail?: string) {
    return (
      <Checkbox
        key={choice.id}
        label={choice.label}
        description={detail}
        checked={choice.checked}
        disabled={disabled(choice) || (choice.field === "projectIds" && !!allProjects?.checked)}
        onChange={(checked) => save(choice, checked)}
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
        <Inventory inventory={inventory} />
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
            {allProjects && (
              <SettingsRow
                title={allProjects.label}
                description="Includes projects added later."
                inlineControl
                control={
                  <Switch
                    label={allProjects.label}
                    value={allProjects.checked}
                    disabled={disabled(allProjects)}
                    onChange={(value) => save(allProjects, value)}
                  />
                }
              />
            )}
            <View>{projects.map((choice) => option(choice))}</View>
            {physical.length > 0 && (
              <>
                <SettingsGroupHeader
                  title="Share physical devices"
                  description="Choose the physical devices these projects can use."
                />
                <View>
                  {physical.map((choice) => option(choice, choice.label === choice.id ? undefined : choice.id))}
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
