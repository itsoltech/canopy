import type { ResearchTrial } from "@canopy/domain/autoresearch";
import { originLabel, originName, outcome } from "@canopy/ui/autoresearch";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Badge } from "../../ui/Badge";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { Expand } from "../../ui/MotionViews";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { Pager } from "./Pager";
import { sourceLabel, trialTitle, type Selection } from "./presentation";
import type { useResearchAction } from "./resource";
import { TrialDetails } from "./TrialDetails";

interface Props extends Selection {
  visible: boolean;
  action: ReturnType<typeof useResearchAction>;
  onClose: () => void;
  onBranch: (id: number) => void;
  compare: number | undefined;
  onCompare: (id: number | undefined) => void;
}

function Relatives({
  run,
  onSelect,
  items,
  title,
  last,
}: Selection & { items: readonly ResearchTrial[]; title: string; last?: boolean }) {
  const c = useColors();
  const type = useTypography();
  const pages = Math.ceil(items.length / 6);
  const [page, setPage] = useState(last ? pages - 1 : 0);

  if (!items.length) return null;

  return (
    <View style={layout.block}>
      <Text
        accessibilityRole="header"
        style={[type.small, weightedFont(type.small.fontFamily, "semibold"), { color: c.text }]}
      >
        {title}
      </Text>
      {pages > 1 && (
        <Pager
          label={`${(page + 1).toLocaleString()} / ${pages.toLocaleString()}`}
          previous={page > 0 ? () => setPage(page - 1) : undefined}
          next={page + 1 < pages ? () => setPage(page + 1) : undefined}
        />
      )}
      <View style={layout.row}>
        {items.slice(page * 6, (page + 1) * 6).map((trial) => (
          <Button
            key={trial.index}
            title={originName(run, trial.index)}
            size="sm"
            reserveTouchTarget
            hint={trial.hypothesis}
            onPress={() => onSelect(trial.index)}
          />
        ))}
      </View>
    </View>
  );
}

function Comparison({ index, current, compare, onCompare, run, onSelect }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState("");
  const id = Number(text);

  const valid =
    /^\d+$/.test(text.trim()) &&
    index.byId.has(id) &&
    id !== current.index &&
    (id > 0 || run.config.mode === "measure");

  const [attempted, setAttempted] = useState(false);

  function choose() {
    if (!valid) {
      setAttempted(true);

      return;
    }

    onCompare(id);
    setExpanded(false);
  }

  return (
    <View>
      <View style={layout.row}>
        <Button
          size="sm"
          reserveTouchTarget
          icon="arrows-right-left"
          title={expanded ? "Cancel" : "Compare rounds"}
          onPress={() => {
            setExpanded(!expanded);
            setAttempted(false);
          }}
        />
        {compare !== undefined && (
          <>
            <Button
              size="sm"
              reserveTouchTarget
              title="Swap rounds"
              onPress={() => {
                onCompare(current.index);
                onSelect(compare);
              }}
            />
            <Button
              size="sm"
              reserveTouchTarget
              title="Clear comparison"
              variant="text"
              onPress={() => onCompare(undefined)}
            />
          </>
        )}
      </View>
      <Expand open={expanded} style={layout.block}>
        <Field
          label="Compare with round"
          value={text}
          placeholder="42"
          keyboardType="number-pad"
          onChangeText={setText}
        />
        {run.config.mode === "measure" && <Notice>Enter 0 for the baseline.</Notice>}
        {attempted && !valid && <Notice error>Enter a different round number from this run.</Notice>}
        <Button title="Compare" onPress={choose} />
      </Expand>
    </View>
  );
}

function TrialBody(props: Props) {
  const { run, index, current: trial, onBranch } = props;
  const c = useColors();
  const type = useTypography();
  const status = outcome(run, trial);
  const measured = run.config.mode === "measure";
  const parent = index.parent(trial.index);
  const synthetic = !measured && !trial.index;
  const { action } = props;
  const ancestors = useMemo(() => index.path(trial.index).slice(0, -1), [index, trial.index]);

  return (
    <ScrollView
      bounces={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={layout.page}
    >
      <View style={layout.row}>
        {trial.pruned ? (
          <Text style={[type.small, { color: c.warning }]}>{status.label}</Text>
        ) : (
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
        )}
        {trial.index > 0 && <Text style={[type.small, { color: c.muted }]}>{originLabel(run, parent?.index)}</Text>}
        {!measured && !synthetic && <Text style={[type.small, { color: c.muted }]}>{sourceLabel(trial)}</Text>}
        {!!trial.strategy && <Text style={[type.small, { color: c.muted }]}>Strategy · {trial.strategy}</Text>}
      </View>
      <Text style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]} selectable>
        {trialTitle(run, trial)}
      </Text>
      <View>
        <View style={layout.row}>
          {!synthetic && (
            <Button
              icon="star"
              size="sm"
              reserveTouchTarget
              title={trial.marked ? "Unpin trial" : "Pin trial"}
              disabled={!action.online}
              busy={action.busy === "mark"}
              onPress={() => action.mark(run.id, trial)}
            />
          )}
          <Button
            size="sm"
            reserveTouchTarget
            icon="git-branch"
            title="Isolate branch"
            onPress={() => onBranch(trial.index)}
          />
          {measured && !run.config.scenarioPath && !!run.revision && trial.decision !== "pending" && (
            <Button
              size="sm"
              reserveTouchTarget
              title="Branch from trial"
              hint="Set up a new run with this trial as the baseline."
              onPress={() => {
                props.onClose();
                router.push({
                  pathname: "/autoresearch",
                  params: { create: "1", clone: run.id, trial: String(trial.index) },
                });
              }}
            />
          )}
        </View>
        {!!action.error && <Notice error>{action.error}</Notice>}
        {!synthetic && run.trials.length > 1 && <Comparison {...props} />}
      </View>
      <TrialDetails {...props} />
      {!!ancestors.length && <Relatives {...props} title="Based on" items={ancestors} last />}
      <Relatives {...props} title="Follow-up rounds" items={index.children(trial.index)} />
    </ScrollView>
  );
}

export function TrialSheet(props: Props) {
  const { run, index, current, onSelect, visible, onClose, compare } = props;
  const { trials } = index;
  const position = visible ? trials.findIndex((t) => t.index === current.index) : -1;
  const previous = trials[position - 1];
  const next = trials[position + 1];
  const against = current.index === compare || (!current.index && run.config.mode === "sources") ? undefined : compare;

  return (
    <Sheet
      visible={visible}
      title={originName(run, current.index)}
      onClose={onClose}
      scroll={false}
      footer={
        trials.length > 1 && (
          <View style={layout.navigation}>
            <Button
              title="Previous"
              icon="chevron-left"
              disabled={!previous}
              onPress={() => previous && onSelect(previous.index)}
            />
            <Button title="Next" icon="chevron-right" disabled={!next} onPress={() => next && onSelect(next.index)} />
          </View>
        )
      }
    >
      {visible && <TrialBody key={current.index} {...props} compare={against} />}
    </Sheet>
  );
}

const layout = StyleSheet.create({
  block: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 8, rowGap: 4 },
  page: { padding: 20, gap: 16, width: "100%", maxWidth: 600, alignSelf: "center" },
  navigation: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "space-between" },
});
