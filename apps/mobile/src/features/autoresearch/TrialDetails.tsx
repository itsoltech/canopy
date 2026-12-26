import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { safeHref } from "@canopy/domain/markdown";
import { change, missedLimit, originName, outcome, parameterChanges, score } from "@canopy/ui/autoresearch";
import type { ReactNode } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { Button, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { Markdown } from "../../ui/markdown/Markdown";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useTrialDetails } from "./resource";
import { reading, sourceLabel, trialTitle, type Selection } from "./presentation";
import { TrialFiles, StageSamples } from "./TrialArtifacts";
import { SavedFiles, Transfer } from "./SavedFiles";
import { toast } from "../../ui/toast-store";

function Section({ title, children }: { title: string; children: ReactNode }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={layout.block}>
      <Text
        accessibilityRole="header"
        style={[type.small, weightedFont(type.small.fontFamily, "semibold"), { color: c.text }]}
      >
        {title}
      </Text>
      {children}
    </View>
  );
}

function Values({ run, trial, parent }: { run: ResearchRun; trial: ResearchTrial; parent: ResearchTrial | undefined }) {
  const c = useColors();
  const type = useTypography();
  const values = parameterChanges(trial, parent);
  const metrics = Array.from(new Set([...Object.keys(trial.metrics), ...Object.keys(parent?.metrics ?? {})]));
  const missed = missedLimit(run.config, trial);

  return (
    <>
      {!!missed && <Text style={[type.small, { color: c.warning }]}>Outside limit · {missed}</Text>}
      {metrics.length > 0 && (
        <Section title={parent ? "Measurements vs " + originName(run, parent.index) : "Measurements"}>
          {metrics.map((name) => {
            const value = reading(trial, name);
            const previous = reading(parent, name);
            const diff = change(value, previous);

            return (
              <View key={name} style={[layout.metric, { borderColor: c.line }]}>
                <Text style={[type.small, { color: c.soft, flexGrow: 1, flexShrink: 1 }]} selectable>
                  {name}
                </Text>
                <Text style={[type.small, layout.number, { color: c.text, flexShrink: 1 }]} selectable>
                  {parent && <Text style={{ color: c.muted }}>{score(previous)} → </Text>}
                  {score(value)}
                  {diff ? " (" + diff + ")" : ""}
                </Text>
              </View>
            );
          })}
          <Text style={[type.meta, { color: c.muted }]}>Duration · {trial.durationMs.toLocaleString()} ms</Text>
        </Section>
      )}
      {!values ? (
        <Notice error>Couldn’t read these parameters. Check the research thread.</Notice>
      ) : values.length ? (
        <Section title={parent ? "Parameters vs " + originName(run, parent.index) : "Parameters"}>
          {values.map(({ name, value, previous, changed }) => (
            <View key={name} style={[layout.parameter, { backgroundColor: c.well }]}>
              <Text style={[type.meta, { color: c.soft }]} selectable>
                {name}
                {parent && !changed ? " · Unchanged" : parent && previous === undefined ? " · Added" : ""}
              </Text>
              <Text style={[type.small, { color: c.text }]} selectable>
                {changed && previous !== undefined && <Text style={{ color: c.muted }}>{previous} → </Text>}
                {value ?? "Removed"}
              </Text>
            </View>
          ))}
        </Section>
      ) : null}
    </>
  );
}

function Citation({ url }: { url: string }) {
  const c = useColors();
  const type = useTypography();
  const href = safeHref(url);

  if (!href || !/^https?:/i.test(href))
    return (
      <Text selectable style={[type.small, { color: c.soft }]}>
        {url}
      </Text>
    );

  return (
    <Pressable
      accessibilityRole="link"
      onPress={() =>
        void Linking.openURL(href).catch(() => toast("Couldn’t open this source. Check the link and try again."))
      }
      style={({ pressed }) => [styles.row, layout.source, pressed && { backgroundColor: c.pressed }]}
    >
      <Text style={[type.small, styles.fill, { color: c.sky }]}>{url}</Text>
      <Icon name="arrow-top-right-on-square" color={c.sky} />
    </Pressable>
  );
}

function Evidence({ trial, measured }: { trial: ResearchTrial; measured: boolean }) {
  return (
    <>
      {!!trial.review && (
        <Section title={measured ? "Implementation notes" : "Review"}>
          <Markdown text={trial.review} />
        </Section>
      )}
      {!!trial.evidence && (
        <Section title={measured ? "Evidence" : "Reviewer’s evidence"}>
          <Markdown text={trial.evidence} />
        </Section>
      )}
      {!!trial.analysis && (
        <Section title="Analysis">
          <Markdown text={trial.analysis} />
        </Section>
      )}
      {!!trial.sources.length && (
        <Section title="Sources">
          {trial.sources.map((source) => (
            <Citation key={source} url={source} />
          ))}
        </Section>
      )}
    </>
  );
}

interface Props extends Selection {
  compare: number | undefined;
  onClose: () => void;
}

export function TrialDetails(props: Props) {
  const { index, current, compare } = props;
  const parent = index.parent(current.index);
  const reference = compare === undefined ? parent : index.byId.get(compare);
  const trials = [current];

  if (reference) trials.push(reference);

  if (parent && reference !== parent) trials.push(parent);

  // A change from pending to a verdict also changes evidence, even if the ID stays the same.
  const key = trials
    .map(
      (trial) =>
        `${trial.index}-${trial.decision === "pending" && props.run.implementing ? "implementing" : trial.decision}`,
    )
    .join("/");

  return <Details key={key} {...props} trials={trials} />;
}

function Details({ run, trials, compare, onClose }: Props & { trials: readonly ResearchTrial[] }) {
  const { data, error, retry } = useTrialDetails(run.id, trials);
  const c = useColors();
  const type = useTypography();
  const measured = run.config.mode === "measure";
  const body = [type.body, { color: c.soft }];

  if (!data)
    return error ? (
      <>
        <Notice error>Couldn’t load the details. Check your connection.</Notice>
        <Button title="Retry" onPress={retry} />
      </>
    ) : (
      <Text accessibilityLiveRegion="polite" style={body}>
        Loading details…
      </Text>
    );
  const [trial, reference] = data;

  const workerName =
    trial.workerName ||
    run.infrastructure?.nodes.find(
      (node) => node.round === trial.index || (!!trial.workerId && node.workerId === trial.workerId),
    )?.name;

  return (
    <>
      {!!workerName && (
        <Section title="Measurement worker">
          <Text style={body} selectable>
            {workerName}
          </Text>
          <Transfer transferredBytes={trial.transferredBytes} reusedBytes={trial.reusedBytes} />
        </Section>
      )}
      {compare !== undefined && reference && (
        <Section title={`Comparing with ${originName(run, reference.index)}`}>
          <Text style={body} selectable>
            {trialTitle(run, reference)}
          </Text>
          <Text style={[type.small, { color: c.muted }]}>
            {outcome(run, reference).label}
            {!!reference.workerName && " · " + reference.workerName}
            {!measured && " · " + sourceLabel(reference)}
          </Text>
          {!!reference.prediction && (
            <Section title="Prediction">
              <Text style={[type.small, { color: c.soft }]} selectable>
                {reference.prediction}
              </Text>
            </Section>
          )}
          {!!reference.falsification && (
            <Section title="What would disprove it">
              <Text style={[type.small, { color: c.soft }]} selectable>
                {reference.falsification}
              </Text>
            </Section>
          )}
        </Section>
      )}
      {!!trial.prediction && (
        <Section title={compare === undefined ? "Prediction" : "Prediction · " + originName(run, trial.index)}>
          <Text style={body} selectable>
            {trial.prediction}
          </Text>
        </Section>
      )}
      {!!trial.falsification && (
        <Section title="What would disprove it">
          <Text style={body} selectable>
            {trial.falsification}
          </Text>
        </Section>
      )}
      {trial.pruned && <Notice>Canopy stopped this trial after screening. The full measurement did not run.</Notice>}
      {measured && <Values run={run} trial={trial} parent={reference} />}
      {!!trial.samples?.length && <StageSamples samples={trial.samples} />}
      {!!trial.artifacts?.length && trial.decision !== "pending" && !trial.pruned && (
        <SavedFiles run={run} index={trial.index} files={trial.artifacts} onClose={onClose} />
      )}
      {measured && <TrialFiles run={run} trial={trial} reference={reference} />}
      <Evidence trial={trial} measured={measured} />
      {compare !== undefined &&
        reference &&
        (reference.analysis || reference.evidence || reference.review || reference.sources.length > 0) && (
          <Section title={originName(run, reference.index)}>
            <Evidence trial={reference} measured={measured} />
          </Section>
        )}
    </>
  );
}

const layout = StyleSheet.create({
  block: { gap: 6 },
  metric: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  number: { fontVariant: ["tabular-nums"] },
  source: { minHeight: 48, gap: 12 },
  parameter: { gap: 2, padding: 10, borderRadius: 8 },
});
