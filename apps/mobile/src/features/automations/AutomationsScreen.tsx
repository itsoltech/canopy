import { useState } from "react";
import { router } from "expo-router";
import { View } from "react-native";
import { starters } from "@canopy/domain/automation-editor";
import { Button, IconButton, Notice, ScreenHeader } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { Accordion } from "../../ui/Accordion";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { ListSkeleton } from "../../ui/Skeleton";
import { SettingsDensity } from "../../ui/density";
import { SettingsGroup, SettingsGroupHeader, SettingsRow } from "../settings/SettingsGroup";
import { ScheduleSettings } from "../settings/ScheduleSettings";
import { useWorkflows } from "./resource";
import { WorkflowRow } from "./WorkflowRow";

function Templates({ empty }: { empty: boolean }) {
  const [open, setOpen] = useState(empty);

  return (
    <View>
      <Button
        title="Start from a template"
        variant="ghost"
        style={{ alignSelf: "flex-start" }}
        icon={open ? "chevron-down" : "chevron-right"}
        onPress={() => setOpen(!open)}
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
            <SettingsGroupHeader
              title="Workflows"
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
            {items && <Templates empty={!items.length} key={items.length ? "filled" : "empty"} />}
          </View>
          <ScheduleSettings />
        </ScreenScroll>
      </SettingsDensity.Provider>
    </ScreenFrame>
  );
}
