import { originName } from "@canopy/ui/autoresearch";
import { branchMap, type BranchScope } from "@canopy/ui/autoresearch-explorer";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../../ui/Button";
import { useColors, useTypography } from "../../../ui/theme";
import type { Selection } from "../presentation";
import { BranchMap } from "./BranchMap";
import { GroupMap } from "./GroupMap";

interface Props extends Selection {
  scopes: BranchScope[];
  onScopes: (scopes: BranchScope[]) => void;
  onFocus: (id: number) => void;
}

function heading({ run, index, scopes }: Props) {
  const scope = scopes.at(-1);

  if (scope?.first !== undefined) return `Group from ${originName(run, scope.first)}`;

  if (scope?.pathTo !== undefined) return `Path to ${originName(run, scope.pathTo)}`;

  if (scope?.root !== undefined) return `Branch from ${originName(run, scope.root)}`;

  if (scope?.around !== undefined) return `Near ${originName(run, scope.around)}`;

  if (index.leaves === index.trials.length && index.trials.some((trial) => trial.index)) return "No recorded branches";

  return `${index.leaves.toLocaleString()} ${index.leaves === 1 ? "branch" : "branches"}`;
}

export function BranchExplorer(props: Props) {
  const { run, index, scopes, onScopes, current, onSelect, onFocus } = props;
  const c = useColors();
  const type = useTypography();
  const scope = scopes.at(-1);

  const { trials, groups, count } = useMemo(
    () => branchMap(index, scope, current.index, 12),
    [index, scope, current.index],
  );

  const { best } = index;
  const center = trials.includes(current) ? current : trials[0];
  const selected = originName(run, current.index);

  function showPath() {
    if (!best) return;
    onFocus(best.index);
    onScopes([{ pathTo: best.index }]);
  }

  return (
    <View style={layout.block}>
      <View style={layout.row}>
        {scopes.length > 0 && (
          <Button
            title="Collapse"
            icon="arrow-uturn-left"
            size="sm"
            reserveTouchTarget
            onPress={() => onScopes(scopes.slice(0, -1))}
          />
        )}
        {scopes.length > 1 && <Button title="Show all" size="sm" reserveTouchTarget onPress={() => onScopes([])} />}
        {best && <Button title="Show best path" icon="git-branch" size="sm" reserveTouchTarget onPress={showPath} />}
        {best && (
          <Button
            title={`Inspect ${originName(run, best.index)}`}
            size="sm"
            reserveTouchTarget
            onPress={() => onSelect(best.index)}
          />
        )}
      </View>
      <Text style={[type.small, { color: c.soft }]}>
        {heading(props)} · {count.toLocaleString()} {count === 1 ? "trial" : "trials"}
      </Text>
      {groups.length > 0 ? (
        <>
          <Text style={[type.meta, { color: c.muted }]}>
            Open a group to see more detail. Each bar shows the group’s share of trials.
          </Text>
          <GroupMap
            groups={groups}
            count={count}
            run={run}
            onOpen={(group) => {
              if (group.count === 1) onSelect(group.first.index);
              else {
                if (!group.selected) onFocus(group.first.index);
                onScopes([...scopes, group.scope]);
              }
            }}
          />
        </>
      ) : center ? (
        <BranchMap {...props} current={center} trials={trials} />
      ) : null}
      <View style={layout.row}>
        <Button
          size="sm"
          reserveTouchTarget
          title={`Focus on ${selected}`}
          onPress={() => onScopes([{ around: current.index }])}
        />
        {index.size(current.index) > 1 && (
          <Button
            size="sm"
            reserveTouchTarget
            title="Isolate branch"
            hint={selected}
            onPress={() => onScopes([{ root: current.index }])}
          />
        )}
      </View>
    </View>
  );
}

const layout = StyleSheet.create({
  block: { gap: 8 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 8 },
});
