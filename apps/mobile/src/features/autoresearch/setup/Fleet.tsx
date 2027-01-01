import { fullRun } from "@canopy/domain/pool-editor";
import type { FleetFields } from "@canopy/ui/autoresearch-plans";
import { StyleSheet, Text, View } from "react-native";
import { AutoGrowingField } from "../../../ui/AutoGrowingField";
import { Checkbox } from "../../../ui/Checkbox";
import { Button, Field, IconButton, Notice } from "../../../ui/components";
import { Expand } from "../../../ui/MotionViews";
import { styles, useColors, useTypography } from "../../../ui/theme";
import { ChoiceField } from "../../automations/fields/ChoiceField";
import { dockerHostSummary, hourlyEstimate, infrastructureName, poolSummary, usd } from "../../worker-pools/pools";
import type { usePlacement } from "./Placement";
import { Pair, RunField, type Controls } from "./RunField";

type Props = Controls & { target: ReturnType<typeof usePlacement> };

function workerCount(fleet: FleetFields) {
  return 1 + fleet.workspaceIds.length + (fleet.poolId ? Number(fleet.count) : 0);
}

export function editFleet(fleet: FleetFields, patch: Partial<FleetFields>) {
  const next = { ...fleet, ...patch };
  const minimum = next.poolId ? Number(next.count) : 1;
  next.parallelism = String(Math.max(minimum, Math.min(Number(next.parallelism), workerCount(next))));

  return next;
}

interface Editor {
  fields: FleetFields;
  update: (patch: Partial<FleetFields>) => void;
  busy: boolean;
}

function numbers(limit: number, start = 1) {
  return Array.from({ length: limit - start + 1 }, (_, index) => ({
    value: String(index + start),
    label: (index + start).toLocaleString(),
  }));
}

function Selected({ name, detail, remove }: { name: string; detail: string; remove: () => void }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={[styles.row, layout.row]}>
      <View style={styles.fill}>
        <Text style={[type.body, { color: c.text }]}>{name}</Text>
        <Text style={[type.small, { color: c.muted }]}>{detail}</Text>
      </View>
      <IconButton label={`Remove “${name}”`} icon="x-mark" style={layout.touch} onPress={remove} />
    </View>
  );
}

function ProjectWorkers({ fields, update, target }: Editor & Pick<Props, "target">) {
  const { places, worker } = target;
  const { workspaceIds } = fields;
  const selected = workspaceIds.map((id) => places.find((p) => p.workspace.id === id));
  const taken = new Set([worker?.id, ...selected.map((p) => p?.worker.id)]);
  const options = places.filter((p) => !taken.has(p.worker.id));

  return (
    <View style={layout.block}>
      <Notice>
        {worker
          ? `“${worker.name}” runs the agents and measures trials. You can add up to 7 other workers.`
          : "Choose a primary worker."}
      </Notice>
      {workspaceIds.map((id, i) => {
        const place = selected[i];
        const status = !place?.worker.online ? "Offline" : !place.worker.fullAccess ? "Needs Full access" : "Online";

        return (
          <Selected
            key={id}
            name={place?.worker.name ?? "Unavailable worker"}
            detail={
              place
                ? [status, place.workspace.rootPath || place.workspace.label].join(" · ")
                : "Choose a worker in this project."
            }
            remove={() => update({ workspaceIds: workspaceIds.filter((value) => value !== id) })}
          />
        );
      })}
      {worker && options.length > 0 && workerCount(fields) < 8 && (
        <ChoiceField
          label="Add project worker"
          value=""
          placeholder="Choose another worker"
          search={options.length > 6 ? "Search workers" : undefined}
          options={options.map(({ workspace, worker: choice }) => ({
            value: workspace.id,
            label: choice.name,
            description: workspace.rootPath || workspace.label,
            wrapLabel: true,
            online: choice.online,
            badge: !choice.online ? "Offline" : !choice.fullAccess ? "Needs Full access" : "Online",
            disabled: !choice.online || !choice.fullAccess,
          }))}
          onChange={(id) => update({ workspaceIds: [...workspaceIds, id] })}
        />
      )}
    </View>
  );
}

function WorkerPool({ target, fields, update, busy }: Editor & Pick<Props, "target">) {
  const { catalog, project } = target;
  const { snapshot, supported } = catalog;
  const options = catalog.pools.filter((p) => p.policy?.enabled);
  const pool = options.find((p) => p.id === fields.poolId);
  const capacity = 7 - fields.workspaceIds.length;

  if (!project || (!fields.poolId && !capacity)) return null;

  if (!fields.poolId && !supported) return null;

  return (
    <View style={layout.block}>
      {snapshot.error ? (
        <>
          {!fields.poolId && <Notice error>Canopy couldn’t load worker pools. Check your connection.</Notice>}
          <Button size="sm" reserveTouchTarget title="Retry" busy={snapshot.loading} onPress={catalog.refresh} />
        </>
      ) : supported && !snapshot.data ? (
        <Notice>Loading worker pools…</Notice>
      ) : !options.length ? (
        <Notice>To add workers on demand, enable a pool for this project in Settings → Workers.</Notice>
      ) : (
        <ChoiceField
          label="Worker pool"
          value={fields.poolId}
          placeholder="Choose another pool"
          search={options.length > 6 ? "Search pools" : undefined}
          options={[
            { value: "", label: "No pool" },
            ...options.map((item) => ({
              value: item.id,
              label: item.name,
              wrapLabel: true,
              description: [
                infrastructureName(item),
                hourlyEstimate(item),
                item.ttlMinutes.toLocaleString() + " min",
              ].join(" · "),
            })),
          ]}
          onChange={(poolId) => update({ poolId, count: "1", maxCostUsd: "" })}
        />
      )}
      {!!fields.poolId && ((!pool && !snapshot.loading) || !!snapshot.error) && (
        <Button size="sm" reserveTouchTarget title="Remove pool" onPress={() => update({ poolId: "" })} />
      )}
      <Expand open={!!pool} style={layout.block}>
        {pool && (
          <Notice>
            {[poolSummary(pool), dockerHostSummary(pool, snapshot.data?.dockerWorkers)].filter(Boolean).join("\n")}
          </Notice>
        )}
        <Pair>
          <ChoiceField
            label="Pool workers"
            options={numbers(Math.min(capacity, pool?.policy?.maxRunning ?? capacity))}
            value={fields.count}
            onChange={(count) => update({ count })}
          />
          <Field
            label="Pool spending limit (USD)"
            value={fields.maxCostUsd}
            editable={!busy}
            keyboardType="decimal-pad"
            onChangeText={(maxCostUsd) => update({ maxCostUsd })}
          />
        </Pair>
        {pool && (
          <Notice>
            {pool.hourlyUsd
              ? `Estimated total for the full ${pool.ttlMinutes.toLocaleString()} min per worker · ${usd(fullRun(pool) * Number(fields.count))}`
              : "This pool has no hourly estimate. Check its rates before starting."}
          </Notice>
        )}
        <Notice>Use a permanent primary worker with the experiment commit checked out.</Notice>
      </Expand>
    </View>
  );
}

function Files({ fields, update, busy }: Editor) {
  return (
    <View style={layout.block}>
      {fields.reuse.map(({ path, index }, i) => (
        <Selected
          key={path}
          name={path}
          detail={
            index < 0
              ? "Saved input"
              : index === 0
                ? "Saved baseline output"
                : `Saved output from round ${index.toLocaleString()}`
          }
          remove={() => update({ reuse: fields.reuse.filter((_, n) => n !== i) })}
        />
      ))}
      {!!fields.reuse.length && <Notice>Reuse saved files on the same primary worker as the original run.</Notice>}
      <AutoGrowingField
        label="Input files"
        placeholder="data/raw.parquet"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="default"
        submitBehavior="newline"
        value={fields.dataPaths}
        editable={!busy}
        onChangeText={(dataPaths) => update({ dataPaths })}
      />
      <Notice>
        Enter one file per line, relative to the primary workspace. Include up to 16 inputs, counting saved files. The
        evaluator reads them from AUTORESEARCH_DATA_DIR.
      </Notice>
      <AutoGrowingField
        label="Output files to save"
        placeholder="results/model.bin"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="default"
        submitBehavior="newline"
        value={fields.outputPaths}
        editable={!busy}
        onChangeText={(outputPaths) => update({ outputPaths })}
      />
      <Notice>
        Enter up to 16 paths relative to AUTORESEARCH_ARTIFACT_DIR, one per line. Canopy saves the last repetition of
        the full stage.
      </Notice>
    </View>
  );
}

export function Fleet({ draft, change, busy, target }: Props) {
  const fields = draft.fleet;
  const update = (patch: Partial<FleetFields>) => change({ fleet: editFleet(fields, patch) });
  const editor = { fields, update, busy };

  return (
    <RunField field="fleet" warning={target.fleetIssue}>
      <Checkbox
        checked={fields.enabled}
        label="Set up workers and files"
        description="Run trials in parallel, share inputs or save outputs."
        disabled={busy}
        onChange={(enabled) => update({ enabled })}
      />
      <Expand open={fields.enabled} style={layout.options}>
        <ProjectWorkers {...editor} target={target} />
        <WorkerPool {...editor} target={target} />
        <ChoiceField
          label="Maximum parallel trials"
          value={fields.parallelism}
          options={numbers(workerCount(fields), fields.poolId ? Number(fields.count) : 1)}
          onChange={(parallelism) => update({ parallelism })}
        />
        <Files {...editor} />
      </Expand>
    </RunField>
  );
}

const layout = StyleSheet.create({
  block: { gap: 8 },
  options: { gap: 16 },
  row: { gap: 8 },
  touch: { width: 48, height: 48 },
});
