import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
import { unifiedTextDiff } from "@canopy/domain/text-diff";
import { originName, score } from "@canopy/ui/autoresearch";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Notice, Segmented } from "../../ui/components";
import { Diff } from "../../ui/Diff";
import { CodeFence } from "../../ui/markdown/CodeFence";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { Disclosure } from "./Disclosure";
import { Pager } from "./Pager";

type Samples = NonNullable<ResearchTrial["samples"]>;

const perPage = 6;

function SamplePage({ samples }: { samples: Samples }) {
  const c = useColors();
  const type = useTypography();
  const [page, setPage] = useState(0);
  const pages = Math.ceil(samples.length / perPage);

  return (
    <>
      {pages > 1 && (
        <Pager
          label={`${(page + 1).toLocaleString()} / ${pages.toLocaleString()}`}
          previous={page ? () => setPage(page - 1) : undefined}
          next={page + 1 < pages ? () => setPage(page + 1) : undefined}
        />
      )}
      {samples.slice(page * perPage, (page + 1) * perPage).map((sample, index) => (
        <View key={index} style={layout.block}>
          <Text style={[type.small, layout.number, weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}>
            {sample.stage} · Repetition {(sample.repetition + 1).toLocaleString()}
          </Text>
          <Text style={[type.small, layout.number, { color: c.soft }]} selectable>
            {Object.entries(sample.metrics)
              .map(([name, value]) => name + " · " + score(value))
              .join("\n")}
          </Text>
          <Text style={[type.meta, layout.number, { color: c.muted }]}>
            Seed {sample.seed.toLocaleString()} · {sample.durationMs.toLocaleString()} ms
          </Text>
        </View>
      ))}
    </>
  );
}

export function StageSamples({ samples }: { samples: Samples }) {
  return (
    <Disclosure
      title="Stage measurements"
      detail={Array.from(new Set(samples.map((sample) => sample.stage))).join(" · ")}
    >
      <SamplePage samples={samples} />
    </Disclosure>
  );
}

function FileChange({ path, before, after }: { path: string; before?: string; after?: string }) {
  const c = useColors();
  const type = useTypography();
  const [view, setView] = useState<"diff" | "file">("diff");

  const change = useMemo(
    () =>
      before !== undefined && after !== undefined && before !== after ? unifiedTextDiff(before, after) : undefined,
    [before, after],
  );

  const content = after ?? before;
  const diff = change?.kind === "text" ? change.diff : undefined;

  return (
    <View style={layout.content}>
      {!!diff && (
        <Segmented<"diff" | "file">
          wrap
          value={view}
          onChange={setView}
          options={[
            { value: "diff", label: "Diff" },
            { value: "file", label: "File contents" },
          ]}
        />
      )}
      {change?.kind === "large" && <Notice>The diff is too large to show. Review the file contents.</Notice>}
      {diff && view === "diff" ? (
        <Diff diff={diff} label={path} bare />
      ) : content ? (
        <CodeFence code={content} lang={path.includes(".") ? path.split(".").at(-1) : undefined} />
      ) : (
        <Text style={[type.small, { color: c.muted }]}>Empty file</Text>
      )}
    </View>
  );
}

interface FileProps {
  run: ResearchRun;
  trial: ResearchTrial;
  reference?: ResearchTrial;
}

export function TrialFiles({ run, trial, reference }: FileProps) {
  const c = useColors();
  const type = useTypography();
  const prior = new Map(reference?.files?.map((file) => [file.path, file.content]));
  const current = new Map(trial.files?.map((file) => [file.path, file.content]));
  const paths = Array.from(new Set([...current.keys(), ...prior.keys()]));

  if (!paths.length) return null;

  return (
    <View>
      <Text
        accessibilityRole="header"
        style={[type.small, weightedFont(type.small.fontFamily, "semibold"), { color: c.text }]}
      >
        {reference ? "File changes vs " + originName(run, reference.index) : "Proposed files"}
      </Text>
      {paths.map((path) => {
        const before = prior.get(path);
        const after = current.get(path);

        const detail =
          after === undefined
            ? "Only in the comparison trial"
            : before === undefined
              ? "Proposed contents"
              : before === after
                ? "Unchanged"
                : "Changed";

        return (
          <Disclosure key={path} title={path} detail={detail}>
            <FileChange path={path} before={before} after={after} />
          </Disclosure>
        );
      })}
    </View>
  );
}

const layout = StyleSheet.create({
  block: { gap: 4 },
  content: { gap: 12 },
  number: { fontVariant: ["tabular-nums"] },
});
