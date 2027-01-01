import type { PermissionMode } from "@canopy/contracts";
import type { ResearchConfig, ResearchSummary } from "@canopy/domain/autoresearch";
import { fleetFields } from "@canopy/ui/autoresearch-plans";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardController } from "react-native-keyboard-controller";
import { useContentInsets, useContentPadding } from "../../../ui/ScreenFrame";
import { styles as common } from "../../../ui/theme";
import { Disclosure } from "../Disclosure";
import { useCloneSource } from "../resource";
import { Advanced } from "./Advanced";
import { matchingCaches, prepareRun, restoreDraft, type Issue, type RunDraft } from "./config";
import { samePlacement, type ResearchDraft } from "./drafts";
import { editFleet, Fleet } from "./Fleet";
import { limitFields, PlanningOptions, StopConditions } from "./StopConditions";
import { Experiment } from "./Experiment";
import { usePlacement } from "./Placement";
import { PlanningSummary, SetupBasics } from "./SetupBasics";
import { Planner } from "./Planner";
import { useValidation, Validation } from "./RunField";
import { Templates } from "./Templates";
import { ValidateSetup } from "./ValidateSetup";

interface Props {
  session: ResearchDraft;
  editing: boolean;
  draft: RunDraft;
  runs: readonly ResearchSummary[];
  busy: boolean;
  cachePager: ReactNode;
  error: string;
  onStart: (config: ResearchConfig) => void;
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

function useSetup({ session, draft, runs, busy }: Props) {
  const focused = useIsFocused();
  const [permission, setPermission] = useState<PermissionMode>();
  const attempts = useRef(0);

  const [attempt, setAttempt] = useState<{ count: number; planning: boolean; field?: keyof RunDraft }>({
    count: 0,
    planning: false,
  });

  useFocusEffect(
    useCallback(
      () => () => {
        setPermission(undefined);
        setAttempt({ count: 0, planning: false });
      },
      [],
    ),
  );
  const target = usePlacement(draft, permission);
  const { caches, saved, restoring, branchIssue } = useStartingRun(runs, draft);
  const result = attempt.count ? (branchIssue ?? prepareRun(draft, target, saved, attempt.planning)) : undefined;

  const { scroll, validation } = useValidation(
    attempt.count,
    attempt.field,
    result && "field" in result ? result : undefined,
  );

  function read(planning = false) {
    void KeyboardController.dismiss();
    const prepared = branchIssue ?? prepareRun(draft, target, saved, planning);

    if ("field" in prepared) {
      const plan = session.getPlan();

      const basic = ["question", "projectId", "workspaceId", "agent", "scenarioPath", ...limitFields].includes(
        prepared.field,
      );

      if (plan.turn || plan.sending || !basic) session.showEditor(true);
      setAttempt({ count: ++attempts.current, planning, field: prepared.field });

      return;
    }

    setAttempt({ count: 0, planning: false });

    return prepared.config;
  }

  function change(patch: Partial<RunDraft>) {
    if (busy) return;

    if (patch.mode) setAttempt({ count: 0, planning: false });
    const current = session.getSetup().fields;
    const next = { ...current, ...patch };

    if (!samePlacement(current, next) || "agent" in patch) setPermission(undefined);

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

    session.edit(next);
  }

  function showEditor(editing: boolean) {
    void KeyboardController.dismiss();
    setAttempt({ count: 0, planning: false });
    setPermission(undefined);
    session.showEditor(editing);
    scroll.ref.current?.scrollTo({ y: 0, animated: false });
  }

  return {
    target,
    change,
    read,
    showEditor,
    setPermission,
    branchIssue,
    focused,
    scroll,
    validation,
    caches,
    saved,
    restoring,
  };
}

export function NewRun(props: Props) {
  const { session, draft, busy, editing, cachePager, error, onStart } = props;

  const {
    target,
    change,
    read,
    showEditor,
    setPermission,
    branchIssue,
    focused,
    scroll,
    validation,
    caches,
    saved,
    restoring,
  } = useSetup(props);

  const controls = { draft, change, busy };
  const insets = useContentInsets();
  const padding = useContentPadding();
  const measured = draft.mode === "measure";
  const planning = useSyncExternalStore(session.subscribe, () => !!session.getPlan().turn || session.getPlan().sending);

  const planner = (
    <Planner
      session={session}
      draft={draft}
      editing={editing}
      onEdit={showEditor}
      read={() => read(true)}
      onApply={(turn, config) => {
        session.apply(turn, { ...draft, ...proposedChanges(draft, config) });

        if (session.getSetup().editing) showEditor(true);
      }}
    />
  );

  return (
    <KeyboardAwareScrollView
      {...scroll}
      enabled={focused}
      bottomOffset={16}
      disableScrollOnKeyboardHide
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      scrollIndicatorInsets={insets}
      contentContainerStyle={[common.page, padding]}
    >
      <Validation.Provider value={validation}>
        <View
          style={styles.form}
          pointerEvents={busy ? "none" : "auto"}
          accessibilityElementsHidden={busy}
          importantForAccessibility={busy ? "no-hide-descendants" : "auto"}
        >
          {editing && planner}
          {!editing && planning ? (
            <PlanningSummary draft={draft} target={target} onEdit={() => showEditor(true)} />
          ) : (
            <SetupBasics {...controls} editing={editing} target={target} branchIssue={branchIssue} />
          )}
          {!editing && !planning && <PlanningOptions {...controls} session={session} />}
          {!editing && planner}
          {editing && measured && (
            <Experiment {...controls} runs={caches} saved={saved} cachePager={cachePager} restoring={restoring} />
          )}
          {editing && draft.mode !== "scenario" && <StopConditions {...controls} />}
          {editing && measured && <Fleet {...controls} target={target} />}
          {editing && draft.mode !== "scenario" && <Advanced {...controls} />}
          {(editing || !planning) && (
            <Disclosure title="Templates">
              <Templates
                read={read}
                onUse={(config) => {
                  change(restoreDraft(config));
                  showEditor(true);
                }}
              />
            </Disclosure>
          )}
        </View>
      </Validation.Provider>
      {editing && (
        <ValidateSetup
          key={String(focused) + "/" + target.permissionMode}
          onPermission={setPermission}
          {...controls}
          read={read}
          error={error}
          onStart={onStart}
          target={target}
        />
      )}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({ form: { gap: 16 } });
