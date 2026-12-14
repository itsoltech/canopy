import type { ui } from "@canopy/contracts";
import { policyErrors } from "@canopy/domain/pool-editor";
import { Notice } from "../../../ui/components";
import { SettingChoice, SettingsGroup, SettingsRow, SettingToggle } from "../../settings/SettingsGroup";
import { AutomationReview, type PolicyEditorProps } from "./AutomationFields";
import { PoolNumber } from "./PoolField";

export function PolicyFields({ pool, bots, update, editing }: PolicyEditorProps) {
  const policy = pool.policy;

  if (!policy) return null;

  const { maxError, readyError, idleError, retentionError, budgetError } = policyErrors(policy);

  function change(patch: Partial<ui.WorkerPoolPolicy>) {
    update((draft) => Object.assign(draft, patch));
  }

  return (
    <>
      <SettingsGroup title="Capacity">
        {editing && (
          <SettingToggle
            disabled={pool.connectionIncomplete}
            description={
              pool.connectionIncomplete ? "Choose “Edit pool” to finish the worker connection first." : undefined
            }
            title="Enable pool"
            value={policy.enabled}
            onChange={(enabled) => change({ enabled })}
          />
        )}
        <PoolNumber
          title="Maximum running workers"
          description={maxError}
          value={policy.maxRunning}
          onChange={(maxRunning) => change({ maxRunning })}
        />
        <PoolNumber
          title="Workers on standby"
          description={
            readyError ??
            (policy.enabled && policy.minReady > 0
              ? "Standby workers can start and incur charges as soon as you save."
              : "Standby workers count toward the running limit.")
          }
          value={policy.minReady}
          onChange={(minReady) => change({ minReady })}
        />
      </SettingsGroup>
      <SettingsGroup title="Idle workers">
        <PoolNumber
          title="Idle time (minutes)"
          description={idleError}
          value={policy.idleMinutes}
          onChange={(idleMinutes) => change({ idleMinutes })}
        />
        <SettingChoice
          compact
          title="When idle"
          value={policy.lifecycle}
          options={[
            { value: "suspend", label: "Stop the worker" },
            { value: "ephemeral", label: "Delete after transferring work back", wrapLabel: true },
          ]}
          description={
            policy.lifecycle === "ephemeral"
              ? "If Canopy can’t return all work, it stops the worker and keeps the workspace."
              : "Resume the worker to recover its workspace."
          }
          onChange={(lifecycle) => change({ lifecycle })}
        />
        <PoolNumber
          title="Retention period (days)"
          description={retentionError ?? "When retention ends, Canopy can resume workers to return work within budget."}
          value={policy.retentionDays}
          onChange={(retentionDays) => change({ retentionDays })}
        />
      </SettingsGroup>
      <SettingsGroup>
        <PoolNumber
          title="Monthly budget (USD)"
          description={budgetError ?? "Enter 0 for no limit."}
          decimal
          value={policy.monthlyUsd}
          onChange={(monthlyUsd) => change({ monthlyUsd })}
        />
      </SettingsGroup>
      <Notice>
        {pool.hourlyUsd
          ? "Each start reserves the estimated cost of a full run. Actual charges can exceed the budget. Set spending limits with your provider."
          : "Without an hourly rate, Canopy can’t enforce this budget. Set spending limits with your provider."}
      </Notice>
      {editing && (
        <SettingsGroup>
          {pool.allowAutomation ? (
            <AutomationReview pool={pool} bots={bots} />
          ) : (
            <SettingsRow
              title="Automation off"
              description={
                pool.managed
                  ? "Choose “Edit pool” to allow bot or agent requests."
                  : "The operator template blocks bot and agent requests."
              }
            />
          )}
        </SettingsGroup>
      )}
    </>
  );
}
