import type { ResearchRun } from "@canopy/domain/autoresearch";
import { originLabel, originName } from "@canopy/ui/autoresearch";
import type { BranchGroup } from "@canopy/ui/autoresearch-explorer";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "../../../ui/Icon";
import { styles, useColors, useTypography, weightedFont } from "../../../ui/theme";
import { resultLabel, trialTitle } from "../presentation";

interface Props {
  groups: readonly BranchGroup[];
  run: ResearchRun;
  count: number;
  onOpen: (group: BranchGroup) => void;
}

// Each link has one channel across the rows it spans. The rows can grow with
// accessibility text size without measuring or redrawing the graph on scroll.
function Rails({ groups, row }: Pick<Props, "groups"> & { row: number }) {
  const c = useColors();
  const group = groups[row];

  const edges = groups.flatMap((entry, to) => {
    const from = groups.findIndex((item) => item.first.index === entry.parentGroup);

    return from < 0 ? [] : [{ from, to }];
  });

  if (!edges.length) return null;
  const width = 24 + Math.max(...edges.map(({ from }) => from)) * 5;

  return (
    <View style={{ width }} accessible={false}>
      {edges.map(({ from, to }) => {
        if (row < from || row > to) return null;
        const ink = groups[from].onBestPath && groups[to].onBestPath ? c.accent : c.ring;
        const left = 5 * from;
        const end = row === from || row === to;

        return (
          <View
            key={to}
            style={[
              layout.line,
              { left, top: row === from ? "50%" : 0, bottom: row === to ? "50%" : 0, backgroundColor: ink },
            ]}
          >
            {end && (
              <View
                style={[
                  layout.elbow,
                  { width: width - left - 6, top: row === from ? 0 : "100%", backgroundColor: ink },
                ]}
              />
            )}
          </View>
        );
      })}
      <View style={[layout.dot, { backgroundColor: group.onBestPath ? c.accent : c.faint }]} />
    </View>
  );
}

function title(run: ResearchRun, group: BranchGroup) {
  if (group.roots > 1) return group.parent ? originLabel(run, group.parent.index) : "Separate branches";

  return originName(run, group.first.index);
}

export function GroupMap({ groups, run, count, onOpen }: Props) {
  const c = useColors();
  const type = useTypography();

  return (
    <View>
      {groups.map((group, i) => {
        const { first, best, selected, onBestPath } = group;
        const name = title(run, group);
        const description = trialTitle(run, first);

        const detail = best
          ? `${run.config.mode === "measure" ? "Best" : "Supported"} · ${originName(run, best.index)} · ${resultLabel(run, best)}`
          : run.config.mode === "measure"
            ? "No eligible result"
            : "No supported hypothesis";

        return (
          <View key={first.index} style={layout.row}>
            <Rails groups={groups} row={i} />
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityHint={group.count === 1 ? "Show details" : "Expand group"}
              onPress={() => onOpen(group)}
              style={({ pressed }) => [
                styles.fill,
                layout.card,
                {
                  borderColor: selected ? c.accent : c.line,
                  backgroundColor: pressed ? c.pressed : selected ? c.softAccent : c.surface,
                },
              ]}
            >
              <View style={[styles.row, { gap: 8 }]}>
                <Text
                  style={[styles.fill, type.small, weightedFont(type.small.fontFamily, "semibold"), { color: c.text }]}
                >
                  {name}
                  {onBestPath && <Text style={{ color: c.accent }}> · Best path</Text>}
                </Text>
                <Text style={[type.meta, { color: c.soft }]}>
                  {group.count.toLocaleString()} {group.count === 1 ? "trial" : "trials"}
                </Text>
                <Icon name={group.count === 1 ? "chevron-right" : "plus"} color={c.icon} />
              </View>
              <Text style={[type.small, { color: c.soft }]} numberOfLines={2}>
                {group.roots > 1 ? `#${first.index} · ${description}` : description}
              </Text>
              <Text numberOfLines={2} style={[type.meta, { color: onBestPath ? c.accent : c.muted }]}>
                {detail}
              </Text>
              <View style={[layout.bar, { backgroundColor: c.well }]}>
                <View
                  style={{
                    width: `${(group.count / count) * 100}%`,
                    minWidth: 2,
                    backgroundColor: onBestPath ? c.accent : c.sky,
                  }}
                />
              </View>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const layout = StyleSheet.create({
  row: { flexDirection: "row", direction: "ltr" },
  line: { position: "absolute", width: 1.5 },
  elbow: { position: "absolute", height: 1.5 },
  dot: { width: 8, height: 8, position: "absolute", right: 2, top: "50%", marginTop: -4, borderRadius: 4 },
  card: { padding: 10, gap: 5, borderRadius: 10, borderWidth: 1, marginVertical: 5 },
  bar: { height: 4, flexDirection: "row", overflow: "hidden", borderRadius: 2 },
});
