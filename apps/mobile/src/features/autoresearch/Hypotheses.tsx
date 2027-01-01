import type { ResearchTrial } from "@canopy/domain/autoresearch";
import { change, decision, missedLimit, originLabel, originName, outcome, score } from "@canopy/ui/autoresearch";
import { trialPage, type TrialFilter, type TrialQuery, type TrialSort } from "@canopy/ui/autoresearch-explorer";
import { useDeferredValue, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Badge } from "../../ui/Badge";
import { EmptyState, IconButton, Notice } from "../../ui/components";
import { SearchField } from "../../ui/SearchField";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { ChoiceField } from "../automations/fields/ChoiceField";
import { Pager } from "./Pager";
import { reading, sourceLabel, trialTitle, type Selection } from "./presentation";
import type { useResearchAction } from "./resource";

function filters(measured: boolean) {
  const values: ResearchTrial["decision"][] = measured
    ? ["improved", "qualified", "guardrail", "rejected", "baseline", "pending"]
    : ["supported", "contradicted", "uncertain", "pending"];

  return [
    { value: "all", label: "All results" },
    { value: "marked", label: "Pinned" },
    { value: "bestPath", label: "Best path" },
    ...(measured ? [{ value: "eligible" as const, label: "Eligible" }] : []),
    ...values.map((value) => ({ value, label: decision[value].label })),
  ] satisfies { value: TrialFilter; label: string }[];
}

export function Hypotheses(props: Selection & { action: ReturnType<typeof useResearchAction>; onPage: () => void }) {
  const { run, index, metric } = props;
  const measured = run.config.mode === "measure";
  const [query, setQuery] = useState<TrialQuery>({});
  const deferred = useDeferredValue(query);

  const { trials, page, pages, total } = useMemo(
    () => trialPage(index, { ...deferred, pageSize: 10, metric }),
    [index, deferred, metric],
  );

  const { action } = props;

  function update(patch: TrialQuery) {
    setQuery({ ...query, page: 0, ...patch });

    if (patch.page !== undefined) props.onPage();
  }

  const pager = pages > 1 && (
    <Pager
      label={`${total.toLocaleString()} results · ${(page + 1).toLocaleString()} / ${pages.toLocaleString()}`}
      previous={page > 0 ? () => update({ page: page - 1 }) : undefined}
      next={page + 1 < pages ? () => update({ page: page + 1 }) : undefined}
    />
  );

  return (
    <View style={layout.block}>
      <SearchField
        value={query.query ?? ""}
        label="Search hypotheses by text or round number"
        placeholder="Hypothesis or #42"
        onChange={(text) => update({ query: text })}
      />
      <View style={layout.row}>
        <View style={layout.field}>
          <ChoiceField<TrialFilter>
            label="Filter"
            value={query.filter ?? "all"}
            options={filters(measured)}
            onChange={(filter) => update({ filter })}
          />
        </View>
        <View style={layout.field}>
          <ChoiceField<TrialSort>
            label="Sort by"
            value={query.sort ?? "newest"}
            options={[
              { value: "newest", label: "Newest first" },
              { value: "oldest", label: "Oldest first" },
              ...(measured
                ? [
                    { value: "highest" as const, label: "Highest value" },
                    { value: "lowest" as const, label: "Lowest value" },
                    { value: "duration" as const, label: "Longest trial" },
                  ]
                : [{ value: "sources" as const, label: "Most sources" }]),
            ]}
            onChange={(sort) => update({ sort })}
          />
        </View>
      </View>
      {pager}
      {!!action.error && <Notice error>{action.error}</Notice>}
      {trials.length === 0 && (
        <EmptyState title="No matching hypotheses" description="Change the filter or search for a different round." />
      )}
      {trials.map((trial) => (
        <Hypothesis key={trial.index} {...props} trial={trial} />
      ))}
      {trials.length > 4 && pager}
    </View>
  );
}

function Hypothesis({
  run,
  index,
  current,
  metric,
  onSelect,
  trial,
  action,
}: Selection & { trial: ResearchTrial; action: ReturnType<typeof useResearchAction> }) {
  const c = useColors();
  const type = useTypography();
  const selected = trial.index === current.index;
  const status = outcome(run, trial);
  const parent = index.parent(trial.index);
  const value = reading(trial, metric);
  const delta = change(value, reading(parent, metric));
  const missed = missedLimit(run.config, trial);
  const title = originName(run, trial.index);
  const measured = run.config.mode === "measure";
  const synthetic = !measured && !trial.index;

  return (
    <View
      style={[
        layout.item,
        { borderColor: selected ? c.accent : c.line, backgroundColor: selected ? c.softAccent : c.surface },
      ]}
    >
      <View style={[styles.row, { gap: 6 }]}>
        <View style={styles.fill}>
          <Text style={[type.meta, { color: selected ? c.accent : c.muted }]}>
            {title}
            {trial.marked && " · Pinned"}
          </Text>
          {trial.index > 0 && <Text style={[type.meta, { color: c.muted }]}>{originLabel(run, parent?.index)}</Text>}
        </View>
        {!trial.pruned && (trial.index > 0 || !!missed) && <Badge tone={status.tone}>{status.label}</Badge>}
        {!synthetic && (
          <IconButton
            icon={trial.marked ? "check-circle" : "star"}
            color={trial.marked ? c.accent : c.icon}
            style={layout.touch}
            label={`${trial.marked ? "Unpin" : "Pin"} ${title}`}
            disabled={!!action.busy || !action.online}
            onPress={() => action.mark(run.id, trial)}
          />
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityHint="Show details and compare rounds"
        onPress={() => onSelect(trial.index)}
        style={({ pressed }) => [layout.body, pressed && { backgroundColor: c.pressed }]}
      >
        <Text style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]} numberOfLines={4}>
          {trialTitle(run, trial)}
        </Text>
        {(!!trial.workerName || !!trial.strategy || trial.pruned) && (
          <Text style={[type.meta, { color: trial.pruned ? c.warning : c.muted }]}>
            {[trial.workerName, trial.strategy && "Strategy · " + trial.strategy, trial.pruned && status.label]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        )}
        {!!trial.prediction && (
          <Text numberOfLines={3} style={[type.small, { color: c.soft }]}>
            {trial.prediction}
          </Text>
        )}
        {measured && (
          <Text style={[type.small, { color: c.text, fontVariant: ["tabular-nums"] }]}>
            {metric} · {score(value)}
            {delta ? " (" + delta + ")" : ""}
            {trial.decision !== "pending" && ` · ${trial.durationMs.toLocaleString()} ms`}
          </Text>
        )}
        {!!missed && <Text style={[type.small, { color: c.warning }]}>{missed}</Text>}
        {!measured && !synthetic && <Text style={[type.meta, { color: c.muted }]}>{sourceLabel(trial)}</Text>}
      </Pressable>
    </View>
  );
}

const layout = StyleSheet.create({
  block: { gap: 10 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 },
  field: { flexGrow: 1, flexBasis: 136, minWidth: 0 },
  touch: { width: 48, height: 48 },
  item: { paddingHorizontal: 12, paddingTop: 4, borderWidth: 1, borderRadius: 12 },
  body: { minHeight: 48, gap: 6, paddingTop: 4, paddingBottom: 12 },
});
