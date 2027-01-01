import type { ResearchNode, ResearchTrial } from "@canopy/domain/autoresearch";
import type { Tone } from "@canopy/domain/status-look";
import { originName, outcome } from "@canopy/ui/autoresearch";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { StatusDot } from "../../ui/Badge";
import { Button, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { Swap } from "../../ui/MotionViews";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { usd } from "../worker-pools/pools";
import { Disclosure } from "./Disclosure";
import { Pager } from "./Pager";
import { trialTitle, type Selection } from "./presentation";
import { SavedFiles, Transfer } from "./SavedFiles";
import { AgentRoles, PoolDetails } from "./WorkerPlan";

const states: Record<ResearchNode["status"], { label: string; tone: Tone }> = {
  ready: { label: "Ready", tone: "emerald" },
  waiting: { label: "Waiting", tone: "amber" },
  transferring: { label: "Transferring", tone: "sky" },
  measuring: { label: "Measuring", tone: "violet" },
  offline: { label: "Offline", tone: "amber" },
  released: { label: "Released", tone: "neutral" },
  failed: { label: "Failed", tone: "rose" },
};

type Props = Pick<Selection, "run" | "index" | "onSelect">;

function workerRounds(trials: readonly ResearchTrial[]) {
  const groups = new Map<string, ResearchTrial[]>();

  for (const trial of trials) {
    if (!trial.workerId) continue;
    const group = groups.get(trial.workerId);

    if (group) group.push(trial);
    else groups.set(trial.workerId, [trial]);
  }

  return groups;
}

function RoundLink({ run, trial, onSelect }: Pick<Props, "run" | "onSelect"> & { trial: ResearchTrial }) {
  const c = useColors();
  const type = useTypography();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Open trial details"
      onPress={() => onSelect(trial.index)}
      style={({ pressed }) => [styles.row, layout.link, pressed && { backgroundColor: c.pressed }]}
    >
      <View style={styles.fill}>
        <Text style={[type.small, layout.numeric, { color: c.sky }]}>
          {originName(run, trial.index)} · {outcome(run, trial).label}
        </Text>
        <Text numberOfLines={2} style={[type.small, { color: c.text }]}>
          {trialTitle(run, trial)}
        </Text>
      </View>
      <Icon name="chevron-right" color={c.icon} />
    </Pressable>
  );
}

interface WorkerProps extends Props {
  node: ResearchNode;
  trials: readonly ResearchTrial[];
  ongoing: boolean;
  last: boolean;
}

function EarlierRounds({ run, trials, onSelect }: Pick<WorkerProps, "run" | "trials" | "onSelect">) {
  const [offset, setOffset] = useState(0);
  const pages = Math.ceil(trials.length / 5);
  const page = Math.min(offset, pages - 1);
  const end = trials.length - page * 5;

  return (
    <View style={layout.block}>
      {pages > 1 && (
        <Pager
          label={`${(page + 1).toLocaleString()} / ${pages.toLocaleString()}`}
          previous={page > 0 ? () => setOffset(page - 1) : undefined}
          next={page + 1 < pages ? () => setOffset(page + 1) : undefined}
        />
      )}
      {trials
        .slice(Math.max(0, end - 5), end)
        .reverse()
        .map((trial) => (
          <RoundLink key={trial.index} run={run} trial={trial} onSelect={onSelect} />
        ))}
    </View>
  );
}

function Worker({ run, node, index, trials, last, ongoing, onSelect }: WorkerProps) {
  const c = useColors();
  const type = useTypography();
  const { label, tone } = states[node.status];
  const colors = useTone(tone);
  const active = ongoing && (node.status === "measuring" || node.status === "transferring");
  const primary = node.workspaceId === run.config.workspaceId;
  const kind = primary ? "Primary worker" : node.pool ? "Pool worker" : "Project worker";
  const latest = node.round === undefined ? trials.at(-1) : index.byId.get(node.round);
  const earlier = latest && latest.index === trials.at(-1)?.index ? trials.slice(0, -1) : trials;

  return (
    <View style={layout.branch}>
      <View accessible={false} style={[layout.stem, { borderColor: c.ring }, last && layout.last]} />
      <View accessible={false} style={[layout.arm, { borderColor: c.ring }]} />
      <View style={[layout.worker, { borderColor: active ? colors.dot : c.ring }]}>
        <View style={layout.wrap}>
          <Text style={[type.meta, { color: c.muted }]}>{kind}</Text>
          <View style={[styles.row, layout.status]}>
            <StatusDot tone={tone} active={active} />
            <Swap value={node.status}>
              <Text accessibilityLiveRegion="polite" style={[type.meta, { color: colors.text }]}>
                {label}
              </Text>
            </Swap>
          </View>
        </View>
        <Text selectable style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
          {node.name}
        </Text>
        <Text style={[type.small, layout.numeric, { color: c.muted }]}>
          {node.completed.toLocaleString()} {node.completed === 1 ? "trial" : "trials"} completed
          {node.costUsd !== undefined && " · " + usd(node.costUsd)}
        </Text>
        <Transfer transferredBytes={node.transferredBytes} reusedBytes={node.reusedBytes} />
        {latest ? (
          <RoundLink run={run} trial={latest} onSelect={onSelect} />
        ) : (
          node.round !== undefined && <Text style={[type.small, { color: c.soft }]}>{originName(run, node.round)}</Text>
        )}
        {earlier.length > 0 && (
          <Disclosure title="Earlier trials" detail={earlier.length.toLocaleString()}>
            <EarlierRounds run={run} trials={earlier} onSelect={onSelect} />
          </Disclosure>
        )}
      </View>
    </View>
  );
}

function Topology({ run, index, onSelect }: Props) {
  const c = useColors();
  const type = useTypography();
  const groups = useMemo(() => workerRounds(run.trials), [run.trials]);
  const { nodes = [], pending = [] } = run.infrastructure ?? {};
  const assigned = new Set(nodes.map((node) => node.round));
  const queued = pending.filter((id) => !assigned.has(id) && !index.byId.get(id)?.workerId);
  const limit = run.config.fleet?.parallelism;
  const ongoing = run.status === "running" || run.status === "paused";

  return (
    <View>
      <View style={[layout.root, { backgroundColor: c.well }]}>
        <View style={[styles.row, layout.status]}>
          <Icon name="server" color={c.icon} />
          <Text
            accessibilityRole="header"
            style={[styles.fill, type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
          >
            {ongoing ? "Worker activity" : "Last worker activity"}
          </Text>
        </View>
        {!!limit && (
          <Text style={[type.small, layout.numeric, { color: c.soft }]}>
            Maximum parallel trials · {limit.toLocaleString()}
            {pending.length > 0 && ongoing && " · " + pending.length.toLocaleString() + " pending"}
          </Text>
        )}
        {ongoing && queued.length > 0 && (
          <>
            <Text style={[type.small, { color: c.muted }]}>Awaiting a worker</Text>
            <View style={layout.wrap}>
              {queued.map((id) => (
                <Button
                  key={id}
                  size="sm"
                  reserveTouchTarget
                  title={originName(run, id)}
                  disabled={!index.byId.has(id)}
                  onPress={() => onSelect(id)}
                />
              ))}
            </View>
          </>
        )}
      </View>
      {nodes.map((node, i) => (
        <Worker
          key={node.leaseId || node.workerId}
          node={node}
          run={run}
          index={index}
          trials={groups.get(node.workerId) ?? []}
          ongoing={ongoing}
          last={i === nodes.length - 1}
          onSelect={onSelect}
        />
      ))}
    </View>
  );
}

export function Infrastructure(props: Props) {
  const { run } = props;
  const { config } = run;
  const fleet = config.fleet;

  return (
    <>
      <Topology {...props} />
      {fleet?.pool && <PoolDetails pool={fleet.pool} />}
      <AgentRoles config={config} />
      {!!fleet?.inputs?.length && <SavedFiles run={run} index={-1} files={fleet.inputs} />}
      {!!fleet?.outputPaths.length && (
        <Disclosure title="Output files to save" detail="Open a completed trial to restore its saved outputs.">
          <Notice>{fleet.outputPaths.join("\n")}</Notice>
        </Disclosure>
      )}
    </>
  );
}

const layout = StyleSheet.create({
  block: { gap: 4 },
  wrap: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 12, rowGap: 4 },
  numeric: { fontVariant: ["tabular-nums"] },
  link: { minHeight: 48, gap: 8, paddingVertical: 6 },
  root: { padding: 12, gap: 6, borderRadius: 10 },
  branch: { paddingLeft: 26, paddingTop: 12 },
  stem: { position: "absolute", left: 8, top: 0, bottom: 0, borderLeftWidth: 2 },
  last: { bottom: undefined, height: 28 },
  arm: {
    position: "absolute",
    left: 8,
    width: 18,
    height: 10,
    top: 28,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    borderBottomLeftRadius: 8,
  },
  worker: { borderWidth: 1, padding: 12, borderRadius: 10, gap: 6 },
  status: { gap: 8 },
});
