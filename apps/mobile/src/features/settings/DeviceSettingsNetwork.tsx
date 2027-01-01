import type { ui } from "@canopy/contracts";
import { safeFailureDetail } from "@canopy/domain/failures";
import { Button } from "../../ui/components";
import { SettingsActions, SettingsGroup, SettingsRow } from "./SettingsGroup";
import { ResourceState, type useSettingsResource } from "./resource";
import { useOpenSettingsSection } from "./navigation";
import { useSetupTask } from "./ConnectorTask";

export function DeviceSettingsNetwork({
  network,
  busy,
}: {
  network: ReturnType<typeof useSettingsResource<ui.NetworkAccess>>;
  busy: boolean;
}) {
  const openSettingsSection = useOpenSettingsSection();
  const task = useSetupTask();

  return (
    <ResourceState resource={network}>
      <SettingsGroup>
        <SettingsRow
          title={
            network.data?.state === "on"
              ? "Network access is on"
              : network.data?.state === "error"
                ? "Network access can’t start"
                : network.data?.state === "off"
                  ? "Network access is off"
                  : "Network access"
          }
          description={
            (network.data?.error && safeFailureDetail(network.data.error)) ||
            network.data?.note ||
            network.data?.addresses.map((address) => address.origin).join("\n")
          }
          control={
            <SettingsActions>
              {network.data?.state === "off" && (
                <Button
                  title="Turn on"
                  size="sm"
                  disabled={network.busy || busy}
                  onPress={() =>
                    void network.run((api) => api.updateNetworkAccess({ action: "set_enabled", enabled: true }))
                  }
                />
              )}
              <Button
                title="Manage"
                size="sm"
                variant="ghost"
                label="Manage network access"
                onPress={() => openSettingsSection("network", task ? { fromTask: task.id } : undefined)}
              />
            </SettingsActions>
          }
        />
      </SettingsGroup>
    </ResourceState>
  );
}
