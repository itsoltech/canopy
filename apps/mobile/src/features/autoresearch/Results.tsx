import { bestMeasurement, type ResearchRun, type ResearchTrial } from "@canopy/domain/autoresearch";
import {
  comparison,
  change,
  decision,
  goal,
  missedLimit,
  observed,
  originName,
  requirement,
  score,
} from "@canopy/ui/autoresearch";
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { toneColors } from "../../ui/tone";
import { reading, trialTitle } from "./presentation";
import { Icon } from "../../ui/Icon";

export function Reviews({ run }: { run: ResearchRun }) {
  const c = useColors();
  const type = useTypography();

  const count = useMemo(() => {
    if (run.sourceCount !== undefined) return run.sourceCount;

    if (run.trials.some((trial) => trial.brief)) return;

    return new Set(run.trials.flatMap((trial) => trial.sources)).size;
  }, [run.sourceCount, run.trials]);

  const counts = useMemo(() => {
    const totals = new Map<ResearchTrial["decision"], number>();

    for (const { decision: key } of run.trials) totals.set(key, (totals.get(key) ?? 0) + 1);

    return totals;
  }, [run.trials]);

  const results = (["supported", "contradicted", "uncertain", "pending"] as const).map((key) => ({
    key,
    total: counts.get(key) ?? 0,
    label:
      key === "pending" && run.status !== "running" && run.status !== "paused" ? "Unfinished" : decision[key].label,
    color: toneColors(decision[key].tone, c),
  }));

  return (
    <View style={layout.block}>
      <View style={layout.row}>
        {results.map(({ key, total, label, color }) =>
          key !== "pending" || total ? (
            <View key={key} style={[styles.row, { gap: 4 }]}>
              <Text style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: color.text }]}>
                {total.toLocaleString()}
              </Text>
              <Text style={[type.small, { color: c.soft }]}>{label}</Text>
            </View>
          ) : null,
        )}
      </View>
      <View style={layout.strip}>
        {results.map(
          (result) =>
            result.total > 0 && (
              <View key={result.key} style={{ flex: result.total, backgroundColor: result.color.dot }} />
            ),
        )}
      </View>
      {count !== undefined && (
        <Text style={[type.small, { color: c.muted }]}>
          {count.toLocaleString()} unique {count === 1 ? "source" : "sources"}
        </Text>
      )}
    </View>
  );
}

export function Results({ run, onSelect }: { run: ResearchRun; onSelect: (index: number) => void }) {
  const c = useColors();
  const type = useTypography();
  const { config } = run;
  const baseline = run.trials.find((trial) => trial.index === 0);
  const best = bestMeasurement(run);
  const raw = useMemo(() => observed(run), [run]);
  const before = reading(baseline, config.metric);
  const after = reading(best, config.metric);
  const delta = change(after, before);
  const difference = comparison(before, after) ?? (delta && before !== after ? `${delta} vs baseline` : undefined);

  function result(title: string, trial: ResearchTrial | undefined, color: string) {
    const outside = trial && missedLimit(config, trial);
    const origin = trial && originName(run, trial.index);
    const detail = outside ? "Outside limit" : title === "Baseline" && trial ? trialTitle(run, trial) : origin;

    return (
      <Pressable
        accessibilityRole="button"
        disabled={!trial}
        accessibilityLabel={[title, score(reading(trial, config.metric)), origin, detail].filter(Boolean).join(", ")}
        onPress={() => trial && onSelect(trial.index)}
        style={({ pressed }) => [layout.tile, pressed && { backgroundColor: c.pressed }]}
      >
        <Text style={[type.meta, { color: c.muted }]}>{title}</Text>
        <Text
          style={[
            type.body,
            weightedFont(type.body.fontFamily, "semibold"),
            {
              fontSize: type.body.fontSize * 1.25,
              lineHeight: type.body.lineHeight * 1.25,
              color,
              fontVariant: ["tabular-nums"],
            },
          ]}
        >
          {score(reading(trial, config.metric))}
        </Text>
        <Text style={[type.meta, { color: outside ? c.warning : c.soft }]}>{trial ? detail : "None yet"}</Text>
      </Pressable>
    );
  }

  return (
    <View style={layout.block}>
      <View style={layout.row}>
        <Text style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.text, flexShrink: 1 }]}>
          {goal(config)}
        </Text>
        {!!config.guardMetric && (
          <View style={[styles.row, { gap: 4, flexShrink: 1 }]}>
            <Icon name="shield-check" color={c.muted} />
            <Text style={[type.small, { color: c.soft, flexShrink: 1 }]}>{requirement(config)}</Text>
          </View>
        )}
      </View>
      <View style={layout.results}>
        {result("Baseline", baseline, c.text)}
        {result("Best eligible", best, c.success)}
        {raw?.index && missedLimit(config, raw) ? result("Best observed", raw, c.warning) : null}
      </View>
      {!!difference && <Text style={[type.meta, { color: c.muted }]}>Best eligible · {difference}</Text>}
    </View>
  );
}

const layout = StyleSheet.create({
  block: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 12, rowGap: 4 },
  strip: { height: 6, flexDirection: "row", overflow: "hidden", gap: 2, borderRadius: 3 },
  tile: { flexBasis: 92, flexGrow: 1, paddingVertical: 4, gap: 2, borderRadius: 6 },
  results: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
