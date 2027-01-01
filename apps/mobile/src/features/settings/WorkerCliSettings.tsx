import { Text, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { CliUpdatesSummary } from "./CliUpdatesSummary";
import { CliProblem } from "./CliProblem";
import { useCliActions } from "./useCliActions";
import { cliInventory, cliRowKey } from "@canopy/domain/release/cli-updates";
import { updateCheckChoices } from "@canopy/domain/update-checks";
import { useAppearance } from "../../state/appearance";
import { Button, Notice } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { SettingsRow, SettingChoice, SettingsActions } from "./SettingsGroup";
import { WorkerCliRow } from "./WorkerCliRow";
import { useOverview } from "../../state/overview";
import { ResourceState, useSettingsAction, workersFollowStream } from "./resource";
import { useDateTime } from "./display";

export function WorkerCliSettings({
  worker,
  readOnly = "",
  onChanged,
  onImport,
}: {
  worker?: ui.Worker;
  readOnly?: string;
  onChanged?: () => void;
  onImport?: () => void;
}) {
  const settings = useAppearance();
  // Workers follow the overview stream: their changes after an action arrive there, no read needed.
  const overview = useOverview();
  const resource = useSettingsAction(workersFollowStream);
  const format = useDateTime();
  const c = useColors();
  const actions = useCliActions(onChanged);
  const check = actions.outcomes[`check/${worker?.id ?? ""}`];
  const current = overview.workers.find((w) => w.id === worker?.id) ?? worker;

  const inventory = current ? cliInventory(current) : [];

  const interval = worker
    ? current?.cliUpdateCheckMinutes === undefined
      ? "inherit"
      : String(current.cliUpdateCheckMinutes)
    : String(settings.user?.cliUpdates?.intervalMinutes ?? 360);

  return (
    <ResourceState resource={resource} gap={8}>
      {!current && <CliUpdatesSummary />}
      {current && (
        <SettingsActions>
          {onImport && <Button title="Import CLI threads" disabled={!current?.online} onPress={onImport} />}
          <Button
            title="Check for updates"
            disabled={(current && !current.online) || !!readOnly}
            busy={!!check?.busy}
            onPress={() => void actions.check(current.id)}
          />
        </SettingsActions>
      )}
      {current && (
        <View style={{ gap: 8 }}>
          <CliProblem
            message="Could not check every CLI. Check the worker’s connection and retry."
            detail={check?.detail}
          />
          {check?.note && <Notice>{check.note}</Notice>}
          {inventory
            .filter((item) => item.tool)
            .map((item) => (
              <WorkerCliRow
                key={cliRowKey(current.id, item.tool!)}
                worker={current}
                item={item}
                disabled={resource.busy || !!readOnly || !current.online}
                actions={actions}
              />
            ))}
          {!inventory.length && (
            <SettingsRow
              title={
                current.online
                  ? "This worker has not reported its CLIs. Update the worker to manage them here."
                  : "Connect the worker to see its CLIs."
              }
            />
          )}
        </View>
      )}
      <SettingChoice
        title={worker ? "Update checks" : "Agent CLI update check frequency"}
        description={
          worker
            ? "Override how often this worker checks for new releases."
            : "Set how often your workers check for agent CLI releases. Checks never install updates."
        }
        value={interval}
        disabled={resource.busy || settings.saving || !!readOnly}
        options={[...(worker ? [{ value: "inherit", label: "Use account" }] : []), ...updateCheckChoices]}
        onChange={(value) => {
          if (!worker)
            void settings.update({
              cliUpdates: create(ui.CliUpdateSettingsSchema, { intervalMinutes: Number(value) }),
            });
          else
            void resource
              .run((api) =>
                api.setWorkerCliUpdateSettings({
                  workerId: worker.id,
                  expectedConfigVersion: current!.configVersion,
                  ...(value !== "inherit" && { intervalMinutes: Number(value) }),
                }),
              )
              .then(onChanged);
        }}
      />
      {current && (
        <Text style={[styles.workMeta, { color: c.muted }]}>
          Last checked {format(current.cliUpdatesCheckedAt?.seconds)} · Next check{" "}
          {current.effectiveCliUpdateCheckMinutes === 0
            ? "manual only"
            : format(current.cliUpdatesNextCheckAt?.seconds)}
        </Text>
      )}
    </ResourceState>
  );
}
