import { useMemo, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import type { ResearchConfig, ResearchSummary } from "@canopy/domain/autoresearch";
import { formatBytes } from "@canopy/domain/format";
import { Checkbox } from "../../../ui/Checkbox";
import { Notice } from "../../../ui/components";
import { Expand } from "../../../ui/MotionViews";
import { ChoiceField } from "../../automations/fields/ChoiceField";
import { useClock } from "../../settings/display";
import { cacheIssue } from "./config";
import { Pair, RunField, RunInput, SetupGroup, type Controls } from "./RunField";

interface Caches {
  runs: readonly ResearchSummary[];
  saved?: ResearchSummary;
  cachePager: ReactNode;
  restoring: boolean;
}

function Guard(controls: Controls) {
  const { draft, change, busy } = controls;

  return (
    <View>
      <Checkbox
        label="Set a limit on another metric"
        checked={draft.guard}
        disabled={busy}
        onChange={(guard) => change({ guard })}
      />
      <Expand open={draft.guard} style={styles.fields}>
        <RunInput
          controls={controls}
          field="guardMetric"
          label="Required metric"
          placeholder="accuracy"
          maxLength={64}
        />
        <Pair>
          <ChoiceField<ResearchConfig["guardDirection"]>
            label="Condition"
            value={draft.guardDirection}
            options={[
              { value: "max", label: "At least" },
              { value: "min", label: "At most" },
            ]}
            onChange={(guardDirection) => change({ guardDirection })}
          />
          <RunInput
            controls={controls}
            field="guardLimit"
            label="Limit"
            keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric"}
          />
        </Pair>
      </Expand>
    </View>
  );
}

function StartingCache({ runs, saved, draft, change, cachePager, restoring }: Controls & Caches) {
  const clock = useClock();

  const options = useMemo(
    () => [
      { value: "", label: "Start empty" },
      ...runs.map((run) => ({
        value: run.id,
        label: run.config.question,
        description: [
          clock.messageTime(new Date(run.createdAt)),
          run.workerName,
          run.revision.slice(0, 10),
          formatBytes(run.cacheBytes),
        ]
          .filter(Boolean)
          .join(" · "),
      })),
    ],
    [runs, clock],
  );

  return (
    <RunField field="cacheFromRunId" warning={restoring ? undefined : cacheIssue(draft, saved)}>
      <ChoiceField
        label="Starting cache"
        placeholder="Choose a cache"
        value={draft.cacheFromRunId}
        search={runs.length > 6 ? "Search runs" : undefined}
        options={options}
        onChange={(cacheFromRunId) => change({ cacheFromRunId })}
      />
      {restoring ? (
        <Notice>Loading the starting cache…</Notice>
      ) : saved ? (
        <Notice>
          Canopy uses commit {saved.revision.slice(0, 10)} from the earlier run. Check that you trust this version.
        </Notice>
      ) : (
        <>
          <Notice>Earlier runs must use the same project, evaluator, arguments, image and seed.</Notice>
          {cachePager}
        </>
      )}
    </RunField>
  );
}

export function Experiment({ runs, saved, cachePager, restoring, ...controls }: Controls & Caches) {
  const { draft, change, busy } = controls;

  return (
    <>
      <RunInput
        controls={controls}
        field="evaluator"
        label="Evaluator script"
        placeholder="experiments/evaluate.py"
        maxLength={256}
      >
        <Notice>
          {draft.branch
            ? "Branches use the same evaluator and commit as the original run."
            : "Enter the path from the Git root. Canopy uses the same commit for every trial."}
        </Notice>
      </RunInput>
      <Pair>
        <RunInput controls={controls} field="metric" label="Metric" placeholder="latency_ms" maxLength={64} />
        <ChoiceField<ResearchConfig["direction"]>
          label="Goal"
          value={draft.direction}
          options={[
            { value: "min", label: "Lower is better" },
            { value: "max", label: "Higher is better" },
          ]}
          onChange={(direction) => change({ direction })}
        />
      </Pair>
      <SetupGroup
        title="Evaluator settings"
        detail={draft.branch ? "Seed · Time limit · Metric limits" : "Seed · Time limit · Metric limits · Cache"}
        fields={["seed", "timeoutSeconds", "guardMetric", "guardLimit", "cacheFromRunId"]}
      >
        <Pair>
          <RunInput controls={controls} field="seed" label="Random seed" keyboardType="number-pad" />
          <RunInput
            controls={controls}
            field="timeoutSeconds"
            label="Time limit per evaluator call (s)"
            keyboardType="number-pad"
          />
        </Pair>
        <Guard {...controls} />
        {!draft.branch && (
          <View>
            <Checkbox
              label="Reuse a cache between trials"
              description="Canopy saves one file up to 256 KiB on the gateway."
              checked={draft.shareCache}
              disabled={busy}
              onChange={(shareCache) => change({ shareCache, cacheFromRunId: "" })}
            />
            <Expand open={draft.shareCache} style={styles.fields}>
              <StartingCache {...controls} runs={runs} saved={saved} cachePager={cachePager} restoring={restoring} />
            </Expand>
          </View>
        )}
      </SetupGroup>
    </>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 16, paddingTop: 8 },
});
