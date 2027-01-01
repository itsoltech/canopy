import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { metricNames, originName, outcome, score } from "@canopy/ui/autoresearch";
import { useMemo, useState } from "react";
import { metricSeries } from "@canopy/ui/autoresearch-explorer";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { IconButton, Button } from "../../ui/Button";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { styles, useColors, useTypography } from "../../ui/theme";
import { toneColors } from "../../ui/tone";
import { reading, type Selection } from "./presentation";

const height = 124;

function scale(values: number[]) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  // Dividing before subtracting keeps opposite, extreme finite values in range.
  const norm = Math.max(1, Math.abs(min), Math.abs(max));
  const span = max / norm - min / norm;

  return (value: number) => (span === 0 ? height / 2 : 12 + ((max / norm - value / norm) / span) * (height - 24));
}

interface Props {
  run: ResearchRun;
  current: ResearchTrial;
  metric: string;
  onMetric: (metric: string) => void;
  onSelect: (index: number) => void;
}

export function MetricSelector({ run, current, metric, onMetric }: Omit<Props, "onSelect">) {
  const c = useColors();
  const type = useTypography();
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const anchor = usePickerAnchor();
  const names = useMemo(() => metricNames(run), [run]);

  const options = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matching = query ? names.filter((name) => name.toLowerCase().includes(query)) : names;

    // Always include an exact match, even if it shares a prefix with many metrics.
    const exact = matching.find((name) => name === search.trim());
    const page = matching.slice(0, 32);

    if (exact && !page.includes(exact)) page.unshift(exact);

    return {
      options: page.map((value) => ({ value, label: value, wrapLabel: true })),
      more: matching.length > page.length,
    };
  }, [names, search]);

  return (
    <>
      <View style={[styles.row, { gap: 12, flexWrap: "wrap" }]}>
        <View style={{ flexGrow: 1, flexBasis: 144, minWidth: 0 }}>
          {names.length > 1 ? (
            <SelectField
              ref={anchor}
              compact
              label="Metric"
              value={metric}
              hideLabel
              expanded={picker}
              onPress={() => setPicker(true)}
            />
          ) : (
            <Text style={[type.small, { color: c.soft }]}>{metric}</Text>
          )}
        </View>
        <Text style={[type.small, { color: c.text, flexShrink: 1, fontVariant: ["tabular-nums"] }]}>
          {originName(run, current.index)} · {score(reading(current, metric))}
        </Text>
      </View>
      {metric !== run.config.metric && (
        <Text style={[type.meta, { color: c.muted }]}>Decisions use {run.config.metric}.</Text>
      )}
      {names.length > 1 && (
        <PickerSheet
          title="Metric"
          anchor={anchor}
          visible={picker}
          onClose={() => setPicker(false)}
          value={metric}
          sections={[{ options: options.options }]}
          search={names.length > 8 ? "Search metrics" : undefined}
          query={search}
          onQueryChange={setSearch}
          note={options.more ? "Search for a metric to narrow the results." : undefined}
          onSelect={onMetric}
        />
      )}
    </>
  );
}

interface Range {
  from: number;
  to: number;
}

function segments({ from, to }: Range, width: number) {
  const size = to - from + 1;
  // A tap either zooms or inspects everywhere in the plot. Don't mix
  // single-round targets with ranges as the screen width changes.
  const capacity = Math.max(3, Math.floor(width / 48));
  const cells = size <= capacity ? size : Math.min(Math.floor(size / 2), capacity);

  return Array.from({ length: cells }, (_, i) => ({
    from: from + Math.floor((size * i) / cells),
    to: from + Math.floor((size * (i + 1)) / cells) - 1,
  }));
}

function rangeName({ from, to }: Range) {
  return `${from.toLocaleString()}–${to.toLocaleString()}`;
}

interface PlotProps {
  width: number;
  run: ResearchRun;
  current: ResearchTrial;
  from: number;
  size: number;
  series: ReturnType<typeof metricSeries>;
  detail: boolean;
}

function Plot({ width, run, current, from, size, series, detail }: PlotProps) {
  const c = useColors();
  const { points, low, high } = series;
  const x = (n: number) => ((n - from + 0.5) / size) * width;
  const y = scale([low ?? 0, high ?? 0]);

  const path = points
    .map(({ value, index: id, breakBefore }, i) => {
      if (value === undefined) return "";
      const startSegment = breakBefore || points[i - 1]?.value === undefined;

      return `${startSegment ? "M" : "L"}${x(id)} ${y(value)}`;
    })
    .join(" ");

  return (
    <Svg style={StyleSheet.absoluteFill} height={height} width={width} accessible={false}>
      {[12, height / 2, height - 12].map((line) => (
        <Line key={line} x1={0} x2={width} y1={line} y2={line} stroke={c.line} strokeDasharray="3 4" />
      ))}
      {!!path.trim() && <Path d={path} fill="none" stroke={c.sky} strokeWidth={2} />}
      {points.map(({ index: id, value, trial }) => {
        if (value === undefined) return null;
        const selected = id === current.index;
        const tone = outcome(run, trial).tone;
        const fill = tone === "neutral" ? c.sky : toneColors(tone, c).dot;

        return (
          <Circle
            key={id}
            cx={x(id)}
            cy={y(value)}
            r={selected ? 6 : detail ? 4 : 2}
            fill={fill}
            stroke={c.background}
            strokeWidth={selected ? 2 : 0}
          />
        );
      })}
    </Svg>
  );
}

export function Trend({ run, index, current, metric, onSelect, onMetric }: Props & Selection) {
  const c = useColors();
  const type = useTypography();
  const [width, setWidth] = useState(0);
  const [ranges, setRanges] = useState<Range[]>([]);
  const start = run.trials[0].index;
  const end = run.trials.at(-1)?.index ?? start;
  const { from, to } = ranges.at(-1) ?? { from: start, to: end };
  const cells = segments({ from, to }, width);
  const size = to - from + 1;
  const limit = Math.max(24, Math.min(120, Math.floor(width / 4)));

  const series = useMemo(
    () => metricSeries(run.trials, metric, { from, to, limit, selected: current.index }),
    [run.trials, metric, from, to, limit, current.index],
  );

  const { points, low, high } = series;
  const detail = cells.length === size;
  const zoomed = ranges.length > 0;

  function move(direction: number) {
    const next = Math.max(start, Math.min(end - size + 1, from + size * direction));
    setRanges([...ranges.slice(0, -1), { from: next, to: next + size - 1 }]);
  }

  return (
    <View style={{ gap: 6 }}>
      <MetricSelector run={run} current={current} metric={metric} onMetric={onMetric} />
      {zoomed && (
        <View style={layout.controls}>
          <IconButton icon="chevron-left" label="Earlier rounds" onPress={() => move(-1)} disabled={from <= start} />
          <Button size="sm" reserveTouchTarget title="Zoom out" onPress={() => setRanges(ranges.slice(0, -1))} />
          <Button size="sm" reserveTouchTarget title="Show all" onPress={() => setRanges([])} />
          <IconButton icon="chevron-right" label="Later rounds" onPress={() => move(1)} disabled={to >= end} />
        </View>
      )}
      <View style={layout.plot} onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
        {width > 0 && (
          <>
            <Plot width={width} run={run} from={from} size={size} series={series} current={current} detail={detail} />
            {cells.map((cell) => {
              const single = cell.from === cell.to;
              const trial = single && index.byId.get(cell.from);
              const active = cell.from <= current.index && current.index <= cell.to;

              const label = trial
                ? [originName(run, trial.index), score(reading(trial, metric)), outcome(run, trial).label].join(", ")
                : `Zoom to rounds ${rangeName(cell)}`;

              return (
                <Pressable
                  key={cell.from}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={label}
                  disabled={single && !trial}
                  onPress={() => (single ? onSelect(cell.from) : setRanges([...ranges, cell]))}
                  style={({ pressed }) => [
                    layout.cell,
                    { flex: cell.to - cell.from + 1 },
                    active && { backgroundColor: c.softAccent },
                    pressed && { backgroundColor: c.pressed },
                  ]}
                >
                  <Text
                    style={[type.meta, layout.number, { color: active ? c.accent : c.muted }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {!cell.from && single ? "Base" : cell.from.toLocaleString()}
                  </Text>
                </Pressable>
              );
            })}
          </>
        )}
      </View>
      <Text style={[type.meta, layout.number, { color: c.soft }]}>
        {low === undefined ? "No values in this range" : `Low ${score(low)} · High ${score(high)}`}
      </Text>
      <Text style={[type.meta, { color: c.muted }]}>
        {series.count > points.length ? `${points.length.toLocaleString()} samples · ` : ""}
        {detail ? "Tap a round to inspect it." : `Rounds ${rangeName({ from, to })}. Tap the chart to zoom in.`}
      </Text>
    </View>
  );
}

const layout = StyleSheet.create({
  controls: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" },
  plot: { flexDirection: "row", direction: "ltr", minHeight: height + 22 },
  cell: { paddingTop: height, alignItems: "center", borderRadius: 6 },
  number: { fontVariant: ["tabular-nums"] },
});
