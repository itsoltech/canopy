import { Fragment } from "react";
import { useOverview } from "../../state/overview";
import { Button, Notice } from "../../ui/components";
import {
  cliCheckTargets,
  cliProductGroups,
  cliUpdateRows,
  type CliUpdateRow,
} from "@canopy/domain/release/cli-updates";
import { SettingsActions, SettingsGroup, SettingsGroupHeader, SettingsRow } from "./SettingsGroup";
import { WorkerCliRow } from "./WorkerCliRow";
import { useCliActions } from "./useCliActions";
import { CliProblem } from "./CliProblem";

export function CliUpdatesSummary({ compact = false }: { compact?: boolean }) {
  const { workers, computers } = useOverview();
  const checks = cliCheckTargets(workers, computers);
  const actions = useCliActions();
  const rows = cliUpdateRows(workers);
  const check = actions.outcomes["check/"];
  const groups = cliProductGroups(rows);
  const targets = groups.flatMap((group) => group.targets);
  const showFleet = targets.length > 1 && (compact || groups.filter((group) => group.targets.length).length > 1);
  const inFlight = (group: readonly CliUpdateRow[]) => group.some(({ key }) => actions.outcomes[key]?.busy);

  const updateAll = (group: readonly CliUpdateRow[]) =>
    Promise.all(group.map(({ worker, item }) => actions.install(worker, item, true)));

  if (!workers.length) return null;

  return (
    <SettingsGroup
      title="Agent CLI updates"
      actions={
        <SettingsActions>
          <Button
            title="Check"
            label="Check for agent CLI updates"
            size="sm"
            disabled={!checks.length}
            busy={!!check?.busy}
            onPress={() => void actions.check("", checks)}
          />
          {showFleet && (
            <Button
              title="Update all CLIs"
              size="sm"
              disabled={inFlight(targets)}
              onPress={() => void updateAll(targets)}
            />
          )}
        </SettingsActions>
      }
    >
      {groups.map((group) => {
        const eligible = group.targets;

        return (
          <Fragment key={group.key}>
            {!compact && eligible.length > 1 && (
              <SettingsGroupHeader
                title={group.name}
                actions={
                  <Button
                    title="Update all"
                    label={`Update all ${group.name} installations`}
                    disabled={inFlight(eligible)}
                    onPress={() => void updateAll(eligible)}
                  />
                }
              />
            )}
            {group.rows.map(({ worker, item, key, individualOnly }) => (
              <WorkerCliRow
                key={key}
                worker={worker}
                item={item}
                actions={actions}
                disabled={false}
                quick
                individualOnly={targets.length > 1 && individualOnly}
              />
            ))}
          </Fragment>
        );
      })}
      {!rows.length && <SettingsRow title="No reported CLI updates." />}
      {check?.detail && (
        <CliProblem
          message="Could not check every CLI. Check the worker’s connection and retry."
          detail={check.detail}
        />
      )}
      {check?.note && <Notice>{check.note}</Notice>}
    </SettingsGroup>
  );
}
