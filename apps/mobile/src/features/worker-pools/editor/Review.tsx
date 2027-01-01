import type { ui } from "@canopy/contracts";
import {
  automaticCloud,
  cloudConnectionLabel,
  cloudImageLabel,
  configurationInfrastructure,
  connectionMissing,
  dockerDraftLabel,
  dockerFields,
  dockerHostLabel,
  fullRun,
  poolUsesTailscale,
} from "@canopy/domain/pool-editor";
import { ProjectScope } from "./PoolProjects";
import { Alert, Notice } from "../../../ui/components";
import { SettingsGroup, SettingsRow } from "../../settings/SettingsGroup";
import { automaticBoat, boatSetupCost, poolSummary, usd } from "../pools";
import type { EditorTarget } from "./steps";
import { AutomationReview } from "./AutomationFields";

export function Review({
  config,
  original,
  snapshot,
  policyOnly,
}: {
  config: ui.PoolConfiguration;
  original?: ui.PoolConfiguration;
  snapshot: ui.WorkerPoolsSnapshot;
  policyOnly: boolean;
}) {
  const { pool } = config;

  if (!pool?.policy) return null;
  const { policy } = pool;
  const entry = configurationInfrastructure(config);
  const cloud = automaticCloud(pool);
  const docker = pool.driver === "docker";
  const connection = poolUsesTailscale(config, snapshot) ? "Tailscale" : "Direct";
  const fields = docker ? dockerFields(config) : entry;

  const host = policyOnly
    ? dockerHostLabel(pool, snapshot.dockerWorkers)
    : dockerDraftLabel(config, snapshot.dockerWorkers);

  const budget = policy.monthlyUsd ? usd(policy.monthlyUsd) + " monthly budget" : "No monthly limit";
  const run = pool.hourlyUsd ? usd(fullRun(pool)) + " per full run" : "No hourly estimate";
  const action = policy.lifecycle === "ephemeral" ? "Return work" : "Stop";
  const retention = policy.retentionDays === 1 ? "1 day" : policy.retentionDays + " days";

  return (
    <>
      <SettingsGroup>
        <SettingsRow title={pool.name} description={pool.id + "\n" + poolSummary(pool)} />
        {docker && (
          <SettingsRow title="Docker host" description={host}>
            {!!original?.storedCredentials.length && !fields?.credentials.length && (
              <Notice>Saving removes the previous Docker host’s credentials from this pool.</Notice>
            )}
          </SettingsRow>
        )}
        <ProjectScope pool={pool} />
        <SettingsRow
          title="Workers"
          description={`${policy.maxRunning} max · ${policy.minReady} on standby · ${pool.ttlMinutes} min runtime limit`}
        />
        <SettingsRow
          title="When idle"
          description={`${action} after ${policy.idleMinutes} min · Keep stopped workers for ${retention}`}
        />
        <SettingsRow title="Estimated cost" description={run + " · " + budget}>
          {policyOnly && automaticBoat(pool) && <Notice>Policy changes keep the prepared Boat machine.</Notice>}
          {automaticBoat(pool) && <Notice>{boatSetupCost} Check your Boat plan.</Notice>}
        </SettingsRow>
        <AutomationReview pool={pool} bots={snapshot.automationBots} />
      </SettingsGroup>
      {!policyOnly && (
        <SettingsGroup title="Worker connection">
          {cloud && <SettingsRow title="Automatic setup" description={cloudImageLabel} />}
          {!automaticBoat(pool) && !cloud && (
            <SettingsRow title={entry?.image.label || "Image"} description={pool.image} />
          )}
          {fields?.settings
            .filter((field) => !docker || field.key === "hostFingerprint")
            .map((field) => (
              <SettingsRow key={field.key} title={field.label} description={config.settings[field.key]} />
            ))}
          {fields?.credentials.map((field) => {
            const value = config.credentials[field.key];
            const stored = config.storedCredentials.includes(field.key);

            if (!stored && !value) return null;

            return (
              <SettingsRow
                key={field.key}
                title={field.label}
                description={value === "" ? "Remove on save" : value ? "Save new credential" : "Keep saved credential"}
              />
            );
          })}
          {cloud ? (
            <SettingsRow title="Gateway connection" description={cloudConnectionLabel} />
          ) : (
            <>
              {snapshot.adapters.includes("pool-tailscale") && (
                <SettingsRow
                  title="Connection"
                  description={config.connectionMode === "auto" ? "Automatic · " + connection : connection}
                />
              )}
              <SettingsRow title="Gateway" description={config.gatewayUrl || "Set up later"} />
              {!!config.fingerprint && <SettingsRow title="Certificate fingerprint" description={config.fingerprint} />}
            </>
          )}
          {pool.runSetup && (
            <SettingsRow
              title="Project setup"
              description="The worker runs the image’s setup script on the project copy."
            />
          )}
        </SettingsGroup>
      )}
      {!policyOnly && original?.pool && automaticBoat(original.pool) && (
        <Notice>
          Saving deletes the private Boat machine used to create workers. Editing only the policy keeps it.
        </Notice>
      )}
    </>
  );
}

function saveEffect(policy: ui.WorkerPoolPolicy, target: EditorTarget) {
  if (policy.enabled)
    return policy.minReady
      ? "Standby workers can start and incur charges as soon as you save."
      : "Workers can start and incur charges as soon as you save.";

  if (target.kind !== "policy")
    return "The pool stays disabled. After saving, test a worker or choose Edit policy to enable it.";

  return target.pool.policy?.enabled
    ? "Saving disables the pool. Enable it again to start or resume workers."
    : "The pool stays disabled. Enable it to start or resume workers.";
}

export function SaveNotice({ config, target }: { config: ui.PoolConfiguration; target: EditorTarget }) {
  const { pool } = config;

  if (!pool?.policy) return null;
  const { policy } = pool;

  if (target.kind === "policy" ? pool.connectionIncomplete : connectionMissing(config))
    return (
      <Notice>
        The pool stays disabled. Choose “Edit pool” to finish the connection before testing or enabling it.
      </Notice>
    );

  const effect = saveEffect(policy, target);

  if (!pool.hourlyUsd)
    return (
      <Alert tone="warning">
        {effect} Without an hourly rate, Canopy can’t enforce cost limits. Check the provider’s rates.
      </Alert>
    );

  if (policy.enabled) return <Alert tone="warning">{effect} Check the provider’s spending limits.</Alert>;

  return <Notice>{effect}</Notice>;
}
