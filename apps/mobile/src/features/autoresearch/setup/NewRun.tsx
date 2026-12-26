import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { PermissionMode } from "@canopy/contracts";
import { fleetFields } from "@canopy/ui/autoresearch-plans";
import type { ResearchConfig, ResearchSummary } from "@canopy/domain/autoresearch";
import { AutoGrowingField } from "../../../ui/AutoGrowingField";
import { Button, Notice, Segmented } from "../../../ui/components";
import { KeyboardViewport } from "../../../ui/KeyboardViewport";
import { Swap } from "../../../ui/MotionViews";
import { ScreenScroll } from "../../../ui/ScreenScroll";
import { permissionLabel } from "../../threads/permissions";
import { Disclosure } from "../Disclosure";
import { useCloneSource } from "../resource";
import { Advanced } from "./Advanced";
import {
  initialDraft,
  matchingCaches,
  prepareRun,
  restoreDraft,
  selectWorkspace,
  type Issue,
  type RunDraft,
} from "./config";
import { editFleet, Fleet } from "./Fleet";
import { StopConditions } from "./StopConditions";
import { Experiment } from "./Experiment";
import { Placement, usePlacement } from "./Placement";
import { Planner } from "./Planner";
import { RunField, RunInput, useValidation, Validation, type Controls } from "./RunField";
import { Templates } from "./Templates";
import { ValidateSetup } from "./ValidateSetup";

interface Props {
  initial?: RunDraft;
  runs: readonly ResearchSummary[];
  busy: boolean;
  cachePager: ReactNode;
  error: string;
  onStart: (config: ResearchConfig) => void;
}

const modes = {
  sources: "Check hypotheses against published evidence. A second thread reviews the sources.",
  measure: "Compare changes to code, models or SQL. Your evaluator measures each proposal against a baseline.",
  scenario: "Run an existing scenario on your worker. The file controls the experiments and their limits.",
};

function Mode({ draft, change, busy, scratch, branchIssue }: Controls & { scratch: boolean; branchIssue?: Issue }) {
  const { mode, branch } = draft;

  if (branch) {
    const origin = branch.index ? `round ${branch.index.toLocaleString()}` : "the original baseline";
    const commit = branch.revision ? "commit " + branch.revision.slice(0, 10) : "the original commit";

    return (
      <RunField field="branch" warning={branchIssue?.message}>
        {!branchIssue && (
          <Notice>
            Canopy repeats {origin} on {commit}. This run starts without a cache.
          </Notice>
        )}
        <Button
          size="sm"
          reserveTouchTarget
          title="Use default baseline"
          variant="text"
          onPress={() => change({ branch: undefined })}
        />
      </RunField>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <Segmented<RunDraft["mode"]>
        wrap
        value={mode}
        onChange={(next) => {
          if (next === mode) return;
          change({
            mode: next,
            cacheFromRunId: "",
            ...(next !== "sources" && scratch && { projectId: "", ...selectWorkspace("") }),
          });
        }}
        options={[
          { value: "sources", label: "Web sources", disabled: busy },
          { value: "measure", label: "Experiment", disabled: busy },
          { value: "scenario", label: "Scenario file", disabled: busy },
        ]}
      />
      <Swap value={mode}>
        <Notice>{modes[mode]}</Notice>
      </Swap>
    </View>
  );
}

function Question({ draft, change, busy }: Controls) {
  return (
    <RunField field="question">
      <AutoGrowingField
        label="Research question"
        placeholder={
          draft.mode === "sources"
            ? "How does a shorter workweek affect staff retention?"
            : "Which index reduces query time without changing the results?"
        }
        maxLength={4000}
        editable={!busy}
        returnKeyType="default"
        submitBehavior="newline"
        value={draft.question}
        onChangeText={(question) => change({ question })}
      />
    </RunField>
  );
}

function useStartingRun(runs: readonly ResearchSummary[], draft: RunDraft) {
  const { mode, projectId, evaluator, seed, shareCache, cacheFromRunId } = draft;
  const measured = mode === "measure";
  const { containerImage, evaluatorArgs } = draft.advanced;
  const source = draft.branch?.id ?? (shareCache ? cacheFromRunId : "");
  const lookup = measured && source && !runs.some((item) => item.id === source);
  const restored = useCloneSource(lookup ? source : "");

  const caches = useMemo(
    () =>
      measured && shareCache
        ? matchingCaches(
            restored.data ? [restored.data, ...runs] : runs,
            projectId,
            evaluator,
            seed,
            containerImage ?? "",
            evaluatorArgs ?? "",
          )
        : [],
    [measured, shareCache, runs, projectId, evaluator, seed, containerImage, evaluatorArgs, restored.data],
  );

  const saved = caches.find((run) => run.id === cacheFromRunId);

  const branchIssue: Issue | undefined =
    draft.branch && restored.missing
      ? { field: "branch", message: "The original run is no longer available. Choose a different starting point." }
      : undefined;

  return { caches, saved, restoring: !!lookup && restored.loading, branchIssue };
}

// The gateway restricts the proposal. Keep placement, execution settings and inactive inputs local.
function proposedChanges(draft: RunDraft, config: ResearchConfig): Partial<RunDraft> {
  const next = restoreDraft(config);
  const advanced = { ...draft.advanced, instructions: next.advanced.instructions };

  const common = {
    question: next.question,
    strategy: next.strategy,
    rounds: next.rounds,
    unlimited: next.unlimited,
    maxMinutes: next.maxMinutes,
    budgetUsd: next.budgetUsd,
    stopOnExhaustion: next.stopOnExhaustion,
    fleet: { ...draft.fleet, autoAgents: next.fleet.autoAgents },
    advanced,
  };

  if (draft.mode !== "measure") return common;

  return {
    ...common,
    metric: next.metric,
    direction: next.direction,
    target: next.target,
    patience: next.patience,
    guard: next.guard,
    guardMetric: next.guardMetric,
    guardDirection: next.guardDirection,
    guardLimit: next.guardLimit,
    advanced: {
      ...advanced,
      minimumDelta: next.advanced.minimumDelta,
      guards: next.advanced.guards,
      objectives: next.advanced.objectives,
      stages: next.advanced.stages,
      sweep: next.advanced.sweep,
      protectedPaths: next.advanced.protectedPaths,
    },
  };
}

export function NewRun({ initial, runs, busy, error, onStart, cachePager }: Props) {
  const [draft, setDraft] = useState(initial ?? initialDraft);
  const [attempt, setAttempt] = useState({ count: 0, planning: false });
  const target = usePlacement(draft);
  const { mode } = draft;
  const measured = mode === "measure";
  const { caches, saved, restoring, branchIssue } = useStartingRun(runs, draft);
  const result = attempt.count ? (branchIssue ?? prepareRun(draft, target, saved, attempt.planning)) : undefined;
  const { scroll, validation } = useValidation(attempt.count, result && "field" in result ? result : undefined);

  function read(planning = false) {
    void KeyboardController.dismiss();
    const prepared = branchIssue ?? prepareRun(draft, target, saved, planning);

    if ("field" in prepared) {
      setAttempt({ count: attempt.count + 1, planning });

      return;
    }

    setAttempt({ count: 0, planning: false });

    return prepared.config;
  }

  function change(patch: Partial<RunDraft>) {
    if (busy) return;

    if (patch.mode) setAttempt({ count: 0, planning: false });
    setDraft((current) => {
      const next = { ...current, trusted: false, ...patch };

      if (!patch.fleet && current.projectId && next.projectId !== current.projectId)
        next.fleet = { ...fleetFields(), autoAgents: current.fleet.autoAgents };
      else if (!patch.fleet && next.workspaceId && next.workspaceId !== current.workspaceId) {
        const primary = target.places.find(({ workspace }) => workspace.id === next.workspaceId);

        next.fleet = editFleet(current.fleet, {
          workspaceIds: current.fleet.workspaceIds.filter(
            (id) =>
              !target.places.some(({ workspace, worker }) => workspace.id === id && worker.id === primary?.worker.id),
          ),
        });
      }

      return next;
    });
  }

  const controls = { draft, change, busy };

  return (
    <KeyboardViewport>
      <ScreenScroll {...scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Validation.Provider value={validation}>
          <View
            style={styles.form}
            pointerEvents={busy ? "none" : "auto"}
            accessibilityElementsHidden={busy}
            importantForAccessibility={busy ? "no-hide-descendants" : "auto"}
          >
            <Mode {...controls} scratch={target.scratch} branchIssue={branchIssue} />
            <Disclosure title="Templates">
              <Templates read={read} onUse={(config) => change(restoreDraft(config))} />
            </Disclosure>
            <Placement target={target} {...controls} />
            {mode === "scenario" && (
              <RunInput
                controls={controls}
                field="scenarioPath"
                label="Scenario file"
                placeholder="experiments/scenario.json"
                maxLength={256}
              >
                <Notice>Enter the path from the workspace.</Notice>
              </RunInput>
            )}
            <Planner
              draft={draft}
              read={() => read(true)}
              onApply={(config) => change(proposedChanges(draft, config))}
            />
            <Question {...controls} />
            {measured && (
              <Experiment {...controls} runs={caches} saved={saved} cachePager={cachePager} restoring={restoring} />
            )}
            {measured && <Fleet {...controls} target={target} />}
            {mode !== "scenario" && (
              <>
                <Advanced {...controls} />
                <StopConditions {...controls} />
              </>
            )}
          </View>
        </Validation.Provider>
        <Notice>Agent threads use “{permissionLabel(PermissionMode.ASK)}”.</Notice>
        <ValidateSetup {...controls} read={read} error={error} onStart={onStart} target={target} />
      </ScreenScroll>
    </KeyboardViewport>
  );
}

const styles = StyleSheet.create({ form: { gap: 16 } });
