import { useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { starters } from "@canopy/domain/automation-editor";
import { useAppearance } from "../../state/appearance";
import { Button, IconButton, Notice, ScreenHeader } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { Accordion } from "../../ui/Accordion";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { ListSkeleton } from "../../ui/Skeleton";
import { SettingsDensity } from "../../ui/density";
import { useDiscoveryInput } from "../explore/actions";
import { SettingsGroup, SettingsGroupHeader, SettingsRow } from "../settings/SettingsGroup";
import { ScheduleSettings } from "../settings/ScheduleSettings";
import { useWorkflows } from "./resource";
import { WorkflowRow } from "./WorkflowRow";
import { WorkflowScreen } from "./WorkflowScreen";

function Templates({ autoOpen }: { autoOpen: boolean }) {
  const [manualOpen, setManualOpen] = useState<boolean>();
  const open = manualOpen ?? autoOpen;

  return (
    <View>
      <Button
        title="Start from a template"
        variant="ghost"
        style={{ alignSelf: "flex-start" }}
        icon={open ? "chevron-down" : "chevron-right"}
        onPress={() => setManualOpen(!open)}
      />
      <Accordion open={open}>
        <SettingsGroup>
          {starters.map((option) => (
            <SettingsRow
              key={option.id}
              title={option.name}
              description={option.detail}
              leading={<Icon name={option.icon} />}
              onPress={() => router.push({ pathname: "/workflow", params: { template: option.id } })}
            />
          ))}
        </SettingsGroup>
      </Accordion>
    </View>
  );
}

export function AutomationsScreen() {
  const input = useDiscoveryInput("workflow");

  // Keep the private message and guide on this route, out of navigation params.
  return input ? <WorkflowScreen input={input} /> : <AutomationList />;
}

function AutomationList() {
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();
  const { tipsEnabled } = useAppearance();
  const { items, error, loading, refresh, action } = useWorkflows();

  return (
    <ScreenFrame
      fullWindow
      header={
        <ScreenHeader
          title="Automations"
          right={
            <IconButton
              icon="arrow-path"
              label="Refresh workflows"
              onPress={refresh}
              busy={loading}
              disabled={action.busy}
            />
          }
        />
      }
    >
      <SettingsDensity.Provider value={true}>
        <ScreenScroll contentContainerStyle={{ maxWidth: 820, gap: 28 }}>
          <View style={{ gap: 12 }}>
            {!!discovery && <Notice error>This draft expired. Go back and open it again.</Notice>}
            <SettingsGroupHeader
              title="Workflows"
              description={
                tipsEnabled && items && !items.length
                  ? "Run several steps on a schedule or after an event, like a failed check."
                  : undefined
              }
              actions={
                <Button
                  title="New workflow"
                  variant="primary"
                  icon="plus"
                  size="sm"
                  disabled={!items || action.busy}
                  onPress={() => router.push("/workflow")}
                />
              }
            />
            {error ? (
              <View style={{ gap: 8 }}>
                <Notice error>{error}</Notice>
                <Button title="Retry" onPress={refresh} disabled={loading} />
              </View>
            ) : null}
            {action.inlineError ? <Notice error>{action.inlineError}</Notice> : null}
            {!items && !error && <ListSkeleton />}
            {!!items?.length && (
              <SettingsGroup>
                {items.map((row) => (
                  <WorkflowRow key={row.item.id} row={row} action={action} />
                ))}
              </SettingsGroup>
            )}
            {items && <Templates autoOpen={tipsEnabled && !items.length} key={items.length ? "filled" : "empty"} />}
          </View>
          <ScheduleSettings />
        </ScreenScroll>
      </SettingsDensity.Provider>
    </ScreenFrame>
  );
}
