import { useState } from "react";
import { randomUUID } from "expo-crypto";
import type { ui } from "@canopy/contracts";
import { View } from "react-native";
import { Button, Notice } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { EnvironmentActionMenu, type EnvironmentAction } from "../settings/EnvironmentActionMenu";
import { useSettingsAction, workersFollowStream } from "../settings/resource";
import { poolFailure, poolLocked, type EditorTarget } from "./editor/steps";
import { PoolLeaseRow } from "./PoolLeaseRow";
import { PoolSummary } from "./PoolSummary";
import { automaticBoat, dockerHostSummary, finished, runEstimate, type PoolCatalog } from "./pools";

interface Props {
  pool: ui.WorkerPool;
  catalog: PoolCatalog;
  edit: (target: EditorTarget) => void;
  viewWorkers: () => void;
}

function testDescription(pool: ui.WorkerPool) {
  if (automaticBoat(pool))
    return [
      `Canopy tests “${pool.name}” without project files. The worker receives the “${pool.profileId}” profile, endpoint key and secrets.`,
      `${runEstimate(pool)} Setup and the test use 2 starts within this time. Boat may charge extra, even in disabled pools.`,
      "Canopy deletes the test worker. If it prepares a private Boat machine, it keeps that machine stopped for future workers.",
    ].join("\n\n");

  const limits = pool.hourlyUsd ? "Budget and worker limits apply." : "Worker limits apply.";

  return `Canopy starts a worker in “${pool.name}” without project files. The worker receives the “${pool.profileId}” profile, endpoint key and secrets. Canopy checks the connection and profile, then deletes the worker.\n\nTests can cost money even in disabled pools. ${limits}\n${runEstimate(pool)}`;
}

export function PoolActions({ pool, catalog, edit, viewWorkers }: Props) {
  const action = useSettingsAction({ ...workersFollowStream, describeFailure: poolFailure });
  const [retry, setRetry] = useState<{ revision: string; id: string }>();
  const { data } = catalog.snapshot;

  if (!data) return null;
  const locked = poolLocked(data, pool.id);
  const trials = data.leases.filter((lease) => lease.poolId === pool.id && lease.trial);
  const running = trials.find((lease) => !finished(lease));
  const latest = running ?? trials[0];
  const disabled = !catalog.live || !!catalog.snapshot.error || action.busy;
  const host = dockerHostSummary(pool, data.dockerWorkers);
  const reference = { poolId: pool.id, revision: pool.revision };

  async function remove() {
    const next = await action.run((api) => api.deletePoolConfiguration(reference));

    if (next) catalog.saved(next);
    else catalog.refresh();
  }

  async function test() {
    const clientRequestId = retry?.revision === pool.revision ? retry.id : randomUUID();
    setRetry({ revision: pool.revision, id: clientRequestId });
    const lease = await action.run((api) => api.testPoolWorker({ ...reference, confirmed: true, clientRequestId }));

    if (lease) {
      setRetry(undefined);
      catalog.received(lease);
    } else catalog.refresh();
  }

  const actions: EnvironmentAction[] = [];

  if (pool.policy && catalog.canEditPolicy)
    actions.push({ label: "Edit policy", onPress: () => edit({ kind: "policy", pool }) });

  if (pool.managed && catalog.canTest)
    actions.push({
      label: "Test worker",
      disabled: !!running || pool.connectionIncomplete,
      onPress: () =>
        confirm({
          title: "Test worker?",
          confirm: "Test worker",
          danger: false,
          description: [host, testDescription(pool)].filter(Boolean).join("\n\n"),
          action: () => void test(),
        }),
    });

  if (pool.managed && catalog.canDelete)
    actions.push({
      label: "Delete pool",
      tone: "danger",
      disabled: locked,
      onPress: () =>
        confirm({
          title: "Delete pool?",
          confirm: "Delete pool",
          description: [
            host,
            `Canopy permanently deletes the settings and saved credentials for “${pool.name}”.`,
            automaticBoat(pool)
              ? "Canopy also deletes the private Boat machine it uses to create workers. Your project files stay in place."
              : "The image and project files stay in place.",
          ]
            .filter(Boolean)
            .join("\n\n"),
          action: () => void remove(),
        }),
    });

  return (
    <>
      <PoolSummary
        pool={pool}
        snapshot={data}
        menu={
          actions.length > 0 && (
            <EnvironmentActionMenu
              title="Pool actions"
              label={`More actions for ${pool.name}`}
              actions={actions}
              disabled={disabled}
            />
          )
        }
      />
      {pool.connectionIncomplete && <Notice>Choose “Edit pool” to finish the worker connection.</Notice>}
      {pool.managed && locked && (
        <Notice>
          {pool.policy?.enabled && pool.policy.minReady > 0
            ? "In Edit policy, set Workers on standby to 0. Then finish requests and remove all workers to edit or delete this pool."
            : "Finish requests and remove all workers to edit or delete this pool."}
        </Notice>
      )}
      {!pool.managed && (
        <Notice>
          {pool.driver === "boat" && data.adapters.includes("boat-fork") && catalog.canConfigure
            ? "The gateway operator’s Boat template uses a saved snapshot. For automatic setup, choose Add worker pool."
            : "The gateway operator manages this template."}
        </Notice>
      )}
      {(action.inlineError || action.error) && <Notice error>{action.inlineError || action.error}</Notice>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
        <Button
          title="View workers"
          label={`View workers in ${pool.name}`}
          size="sm"
          reserveTouchTarget
          onPress={viewWorkers}
        />
        {pool.managed && catalog.canConfigure && (
          <Button
            title="Edit pool"
            label={`Edit pool ${pool.name}`}
            size="sm"
            reserveTouchTarget
            disabled={disabled || locked}
            onPress={() => edit({ kind: "edit", pool })}
          />
        )}
      </View>
      {latest && <PoolLeaseRow key={latest.id} lease={latest} catalog={catalog} />}
    </>
  );
}
