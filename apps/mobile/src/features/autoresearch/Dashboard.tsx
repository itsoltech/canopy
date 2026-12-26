import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { formatSpan } from "@canopy/domain/format";
import { originName, outcome, score } from "@canopy/ui/autoresearch";
import { paretoTrials } from "@canopy/ui/autoresearch-plans";
import { topBranches } from "@canopy/ui/autoresearch-explorer";
import { useIsFocused } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "../../ui/Icon";
import { useForegroundInterval } from "../../ui/interval";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { resultLabel, trialTitle, type Selection } from "./presentation";
import { Notice } from "../../ui/components";
import { Results, Reviews } from "./Results";
import { Trend } from "./Trend";

function time(ms: number | undefined) {
  if (ms === undefined) return "—";

  return ms < 1000 ? `${ms.toLocaleString()} ms` : formatSpan(ms);
}

function price(value: number | undefined) {
  if (value === undefined) return "—";

  return value.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 });
}

function Stat({ title, value }: { title: string; value: string }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={layout.stat}>
      <Text numberOfLines={1} style={[type.meta, { color: c.muted }]}>
        {title}
      </Text>
      <Text style={[type.body, layout.numeric, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
        {value}
      </Text>
    </View>
  );
}

export function Usage({ run }: { run: ResearchRun }) {
  const c = useColors();
  const type = useTypography();
  const focused = useIsFocused();
  const ongoing = run.status === "running" || run.status === "paused";
  const [now, setNow] = useState(Date.now);
  useForegroundInterval(() => setNow(Date.now()), 10000, focused && ongoing);

  const elapsed = Math.max(
    0,
    (run.finishedAt ?? (ongoing ? Math.max(now, run.updatedAt) : run.updatedAt)) - run.createdAt,
  );

  const { agentMs, evaluatorMs } = run;
  const budget = run.config.budgetUsd;
  const cost = [price(run.costUsd), budget && price(budget)].filter(Boolean).join(" / ");
  const measured = run.config.mode === "measure";
  const parallel = (run.config.fleet?.parallelism ?? 1) > 1;
  const known = agentMs !== undefined || evaluatorMs !== undefined;
  const used = (agentMs ?? 0) + (evaluatorMs ?? 0);
  const share = elapsed ? Math.min(1, used / elapsed) : 0;

  return (
    <View style={[layout.block, layout.section, { borderColor: c.line }]}>
      <Text style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]} selectable>
        {run.config.fleet ? "Usage across workers" : run.workerName || "Worker"}
      </Text>
      <View style={layout.stats}>
        <Stat title="Elapsed" value={time(elapsed)} />
        <Stat title="Agent time" value={time(agentMs)} />
        {measured && <Stat title="Evaluator time" value={time(evaluatorMs)} />}
      </View>
      {parallel && evaluatorMs !== undefined && (
        <Notice>Evaluator time adds up across workers and can exceed elapsed time.</Notice>
      )}
      {!parallel && known && elapsed > 0 && (
        <View style={layout.block}>
          <View style={[layout.strip, { backgroundColor: c.well }]}>
            <View style={{ width: `${share * 100}%`, backgroundColor: c.sky }} />
          </View>
          <Text style={[type.meta, layout.numeric, { color: c.muted }]}>
            {measured ? "Agent and evaluator time" : "Agent time"} ·{" "}
            {share.toLocaleString(undefined, { style: "percent", maximumFractionDigits: 1 })} of elapsed time including
            pauses
          </Text>
        </View>
      )}
      <View style={layout.stats}>
        <Stat title={budget ? "Model cost / budget" : "Model cost (USD)"} value={cost} />
        <Stat title="Tokens" value={run.tokens?.toLocaleString() ?? "—"} />
      </View>
      <Text style={[type.meta, { color: c.muted }]}>
        {run.costIncomplete
          ? "Some turns have no cost data. The total is incomplete."
          : "Model costs use reported or estimated usage."}
        {budget ? " The last turn can exceed the budget." : ""}
      </Text>
    </View>
  );
}

function Heading({ title }: { title: string }) {
  const c = useColors();
  const type = useTypography();

  return (
    <Text
      accessibilityRole="header"
      style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
    >
      {title}
    </Text>
  );
}

function SummaryRow({
  title,
  detail,
  note,
  branch,
  onPress,
}: {
  title: string;
  detail: string;
  note: string;
  branch?: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const type = useTypography();

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        layout.item,
        { borderColor: c.line },
        pressed && { backgroundColor: c.pressed },
      ]}
    >
      <View style={[styles.fill, { gap: 4 }]}>
        <Text style={[type.meta, { color: c.muted }]}>{title}</Text>
        <Text style={[type.body, { color: c.text }]} numberOfLines={2}>
          {detail}
        </Text>
        <Text style={[type.small, layout.numeric, { color: c.soft }]} numberOfLines={2}>
          {note}
        </Text>
      </View>
      <Icon name={branch ? "git-branch" : "chevron-right"} color={c.icon} />
    </Pressable>
  );
}

interface Props extends Selection {
  onMetric: (name: string) => void;
  onBranch: (id: number) => void;
}

function latestFindings(trials: readonly ResearchTrial[]) {
  const recent: ResearchTrial[] = [];

  for (let i = trials.length - 1; i >= 0 && recent.length < 3; i--) {
    const trial = trials[i];

    if (trial.index && trial.decision !== "pending") recent.push(trial);
  }

  return recent;
}

function Frontier({ run, onSelect }: Pick<Selection, "run" | "onSelect">) {
  const { config } = run;
  const frontier = useMemo(() => paretoTrials(run), [run]);

  if (!frontier.length) return null;
  const goals = [config, ...(config.objectives ?? [])];

  return (
    <View>
      <Heading title="Pareto frontier" />
      <Notice>No other eligible trial improves one of these metrics without making another worse.</Notice>
      {frontier.slice(0, 6).map((trial) => (
        <SummaryRow
          key={trial.index}
          title={originName(run, trial.index)}
          detail={trialTitle(run, trial)}
          note={goals.map(({ metric }) => metric + " " + score(trial.metrics[metric])).join(" · ")}
          onPress={() => onSelect(trial.index)}
        />
      ))}
      {frontier.length > 6 && <Notice>Showing the first 6 of {frontier.length.toLocaleString()} trials.</Notice>}
    </View>
  );
}

export function Dashboard(props: Props) {
  const { run, index, onSelect, onBranch } = props;
  const branches = useMemo(() => topBranches(index), [index]);
  const recent = useMemo(() => latestFindings(run.trials), [run.trials]);
  const pending = run.trials.slice(-8).filter((trial) => trial.decision === "pending");
  const measured = run.config.mode === "measure";
  const active = run.status === "running" || run.status === "paused";

  function finding(trial: ResearchTrial) {
    return (
      <SummaryRow
        key={trial.index}
        title={originName(run, trial.index) + " · " + outcome(run, trial).label}
        detail={trial.hypothesis}
        note={trial.decision === "pending" ? trial.prediction || resultLabel(run, trial) : resultLabel(run, trial)}
        onPress={() => onSelect(trial.index)}
      />
    );
  }

  return (
    <>
      {measured ? (
        <>
          <Results run={run} onSelect={onSelect} />
          <Trend {...props} />
          {!!run.config.objectives?.length && <Frontier run={run} onSelect={onSelect} />}
        </>
      ) : (
        <Reviews run={run} />
      )}
      {active && pending.length > 0 && (
        <View>
          <Heading title={pending.length === 1 ? "Current hypothesis" : "Current hypotheses"} />
          {pending.map(finding)}
        </View>
      )}
      <Usage run={run} />
      {branches.length > 0 && (
        <View>
          <Heading title="Promising branches" />
          {branches.map(({ root, best, count }) => (
            <SummaryRow
              key={root.index}
              branch
              title={`${originName(run, root.index)} · ${count.toLocaleString()} ${count === 1 ? "trial" : "trials"}`}
              detail={root.hypothesis}
              note={`${measured ? "Best" : "Supported"} · ${originName(run, best.index)} · ${resultLabel(run, best)}`}
              onPress={() => onBranch(root.index)}
            />
          ))}
        </View>
      )}
      {!!recent.length && (
        <View>
          <Heading title="Latest findings" />
          {recent.map(finding)}
        </View>
      )}
    </>
  );
}

const layout = StyleSheet.create({
  block: { gap: 8 },
  numeric: { fontVariant: ["tabular-nums"] },
  section: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  stat: { flexGrow: 1, flexShrink: 1, minWidth: 92, gap: 3 },
  strip: { height: 6, flexDirection: "row", overflow: "hidden", borderRadius: 3 },
  item: { gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
