import type { ResearchRun } from "@canopy/domain/autoresearch";
import { statusLook } from "@canopy/domain/status-look";
import { needsYou } from "@canopy/domain/thread-activity";
import { reportFileName, researchActivity, roundLabel, runSettings, stopLabel } from "@canopy/ui/autoresearch";
import { reportParts } from "@canopy/ui/autoresearch-client";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";
import { Badge } from "../../ui/Badge";
import { AutoGrowingField } from "../../ui/AutoGrowingField";
import { Button, IconButton, Notice, Sheet } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { ProgressBar } from "../../ui/ProgressBar";
import { toast } from "../../ui/toast-store";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { exportMarkdown } from "../files/local-file";
import { profileValue, providerName } from "../models/catalog";
import { useResearchAction, useResearchRequest, useRunDeletion } from "./resource";
import { useOpenRunHistory } from "./navigation";
import { AgentActivity } from "./AgentActivity";
import { Explorer, type ExplorerProps } from "./Explorer";
import { ThreadLink } from "./ThreadLink";
import { Disclosure } from "./Disclosure";

function usePlacement(run: ResearchRun) {
  const { projects, workers } = useOverview();
  const { config } = run;
  const project = projects.find((p) => p.id === config.projectId && !p.nodeId);
  const workspace = project?.workspaces.find((w) => w.id === config.workspaceId);
  const worker = workers.find((w) => w.id === workspace?.workerId && !w.nodeId);
  const profile = profileValue(config.profileId);

  const instance = worker?.providerInstances.find(
    (item) => item.harness === config.provider && profileValue(item.id) === profile,
  );

  const account = instance?.label || profile || "Device login";
  const model = [providerName(config.provider), config.model || "Default model", account].filter(Boolean).join(" · ");
  const name = project?.kind === "scratch" ? "No project" : (project?.name ?? "");

  return { worker, settings: runSettings(run, name, model, new Date(run.createdAt).toLocaleString()) };
}

function progress(run: ResearchRun, phase: string, offline: boolean, waiting: boolean) {
  if (offline) return "Worker offline. Reconnect it to continue.";

  if (waiting) {
    if (run.implementing) return "The implementer needs input. Open the implementation thread.";

    return run.phase === "review"
      ? "The reviewer needs input. Open the reviewer thread."
      : "The agent needs input. Open the research thread.";
  }

  if (
    !run.config.scenarioPath &&
    run.infrastructure?.message &&
    !/\bjson\b|[{}]/i.test(run.infrastructure.message) &&
    (run.phase === "baseline" || run.phase === "measure")
  )
    return run.infrastructure.message;

  return phase + "…";
}

function RunControls({ run, phase }: { run: ResearchRun; phase: string }) {
  const c = useColors();
  const type = useTypography();
  const action = useResearchAction();
  const paused = run.status === "paused";
  const disabled = !!action.busy || !action.online;

  const stop = () =>
    confirm({
      title: "Stop this run?",
      confirm: "Stop run",
      description:
        "Canopy skips all remaining steps. The current step can still finish. You can’t resume a stopped run.",
      action: () => action.control("stop", run.id),
    });

  return (
    <View style={layout.block}>
      {run.config.rounds > 0 && (
        <ProgressBar
          done={BigInt(run.round)}
          total={BigInt(run.config.rounds)}
          label="Rounds completed"
          tone={paused ? "amber" : "sky"}
        />
      )}
      {!paused && (
        <Text accessibilityLiveRegion="polite" style={[type.body, { color: c.text }]}>
          {phase}
        </Text>
      )}
      {!run.config.scenarioPath && (
        <Text style={[type.small, { color: c.muted }]}>
          {paused ? "The current step can finish while the run is paused." : "Pausing lets the current step finish."}
        </Text>
      )}
      <View style={layout.row}>
        <Button
          icon={paused ? "play" : "pause"}
          title={paused ? "Resume run" : "Pause run"}
          variant={paused ? "primary" : "secondary"}
          busy={action.busy === "pause" || action.busy === "resume"}
          disabled={disabled}
          onPress={() => action.control(paused ? "resume" : "pause", run.id)}
        />
        <Button
          icon="stop"
          title="Stop run"
          variant="danger"
          disabled={disabled}
          busy={action.busy === "stop"}
          onPress={stop}
        />
      </View>
      {run.phase !== "report" && <HypothesisQueue run={run} action={action} />}
      {!!action.error && <Notice error>{action.error}</Notice>}
    </View>
  );
}

function HypothesisQueue({ run, action }: { run: ResearchRun; action: ReturnType<typeof useResearchAction> }) {
  const [text, setText] = useState("");
  const c = useColors();
  const type = useTypography();
  const queue = run.queuedHypotheses ?? [];

  function add() {
    const hypothesis = text.trim();

    if (!hypothesis) return;
    action.enqueue(run.id, hypothesis, () => {
      setText("");
      toast("Hypothesis queued");
    });
  }

  return (
    <Disclosure
      title="Queue a hypothesis"
      detail={queue.length ? queue.length.toLocaleString() + " queued" : undefined}
    >
      {queue.map((hypothesis, index) => (
        <Text key={index} selectable style={[type.body, { color: c.text }]}>
          {(index + 1).toLocaleString()}. {hypothesis}
        </Text>
      ))}
      <AutoGrowingField
        label="Hypothesis"
        maxLength={1000}
        value={text}
        editable={action.busy !== "enqueue"}
        returnKeyType="default"
        submitBehavior="newline"
        onChangeText={setText}
      />
      <Button
        title="Add to queue"
        size="sm"
        reserveTouchTarget
        disabled={!text.trim() || !!action.busy || !action.online}
        busy={action.busy === "enqueue"}
        onPress={add}
      />
    </Disclosure>
  );
}

function RunSettings({
  run,
  settings,
  visible,
  onClose,
}: {
  run: ResearchRun;
  settings: ReturnType<typeof runSettings>;
  visible: boolean;
  onClose: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const { config } = run;

  return (
    <Sheet title="Run settings" visible={visible} onClose={onClose}>
      <View style={{ gap: 16 }}>
        <Text selectable style={[type.body, { color: c.text }]}>
          {config.question}
        </Text>
        {!config.scenarioPath && (
          <View>
            <Text style={[type.small, { color: c.muted }]}>Maximum rounds</Text>
            <Text style={[type.body, { color: c.text }]}>
              {config.rounds ? config.rounds.toLocaleString() : "No round limit"}
            </Text>
          </View>
        )}
        {settings.map(({ name, value }) => (
          <View key={name}>
            <Text style={[type.small, { color: c.muted }]}>{name}</Text>
            <Text style={[type.body, { color: c.text }]} selectable>
              {value}
            </Text>
          </View>
        ))}
      </View>
    </Sheet>
  );
}

function DeleteRun({ run }: { run: ResearchRun }) {
  const action = useRunDeletion(run);
  const history = useOpenRunHistory();

  function remove() {
    const threads = run.threadId || run.reviewThreadId || run.implementerThreadId;

    confirm({
      title: "Delete this run?",
      confirm: "Delete run",
      description: [
        "Canopy permanently deletes this run’s history, hypotheses and report.",
        ...(threads ? ["It also deletes the run’s agent threads and transcripts."] : []),
        "You can’t undo this.",
        "\n\nCanopy keeps the planning thread and any threads you continued yourself or forked from.",
        "Canopy queues unused private files for deletion.",
        "You keep files shared with other runs, restored copies and original project files.",
      ].join(" "),
      action: () =>
        action.remove(run.id, () => {
          history();
          toast("Run deleted");
        }),
    });
  }

  return (
    <>
      <Button
        title="Delete run"
        variant="danger"
        icon="trash"
        size="sm"
        reserveTouchTarget
        multiline
        busy={action.busy === "delete"}
        disabled={!action.online}
        onPress={remove}
      />
      {!!action.error && (
        <View style={{ flexBasis: "100%" }}>
          <Notice error>{action.error}</Notice>
        </View>
      )}
    </>
  );
}

export function RunDetail({ run, scroll }: ExplorerProps) {
  const { config } = run;
  const { settings, worker } = usePlacement(run);

  const activity = researchActivity(run);
  const current = activity.agents.find((agent) => agent.role === activity.active);
  const thread = useOverviewThread(current?.threadId || undefined);
  const waiting = !!thread && needsYou(thread);
  const offline = worker?.online === false;

  const [details, setDetails] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const longQuestion = config.question.length > 120 || config.question.split("\n").length > 3;
  const [saving, setSaving] = useState(false);
  const request = useResearchRequest();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const c = useColors();
  const type = useTypography();
  const status = statusLook(run.status);
  const measured = config.mode === "measure";
  const hasData = !!(run.trials.length || run.report);

  async function save() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);

    try {
      const parts = reportParts(request, run, settings, controller.signal);

      if (await exportMarkdown(reportFileName(run), parts, controller.signal)) toast("Report saved.");
    } catch {
      if (!controller.signal.aborted)
        toast("Couldn’t export the report. Check your connection and free space, then try again.");
    } finally {
      pending.current = null;

      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <>
      <View style={layout.block}>
        <View style={[styles.row, { gap: 4 }]}>
          <View style={[layout.row, styles.fill]}>
            <Badge dot tone={status.tone}>
              {status.label}
            </Badge>
            <Text style={[type.meta, { color: c.muted }]}>
              {config.scenarioPath ? "Scenario file" : measured ? "Experiment" : "Web sources"} · {roundLabel(run)}
            </Text>
          </View>
          <IconButton icon="information-circle" label="Run settings" onPress={() => setDetails(true)} />
          {hasData && (
            <IconButton icon="arrow-down-tray" label="Export report" onPress={() => void save()} busy={saving} />
          )}
        </View>
        {!!run.stopReason && <Text style={[type.small, { color: c.soft }]}>{stopLabel(run)}</Text>}
        <Text
          accessibilityRole="header"
          numberOfLines={longQuestion && !expanded ? 4 : undefined}
          style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
        >
          {config.question}
        </Text>
        {longQuestion && (
          <Button
            size="sm"
            variant="text"
            style={{ alignSelf: "flex-start" }}
            title={expanded ? "Show less" : "Show full question"}
            onPress={() => setExpanded(!expanded)}
          />
        )}
        <View style={layout.row}>
          {!config.scenarioPath && (
            <AgentActivity activity={activity} status={run.status} offline={offline} waiting={waiting} />
          )}
          <Button
            size="sm"
            reserveTouchTarget
            title="Clone run"
            onPress={() => router.push({ pathname: "/autoresearch", params: { create: "1", clone: run.id } })}
          />
          <ThreadLink title="Open research thread" id={run.threadId} />
          <ThreadLink title="Open implementation thread" id={run.implementerThreadId} />
          <ThreadLink title="Open reviewer thread" id={run.reviewThreadId} />
          {(run.status === "completed" || run.status === "stopped" || run.status === "failed") && (
            <DeleteRun run={run} />
          )}
        </View>
        {!!run.scenarioSummary && (
          <Text selectable style={[type.body, { color: c.soft }]}>
            {run.scenarioSummary}
          </Text>
        )}
      </View>
      {(run.status === "running" || run.status === "paused") && (
        <RunControls run={run} phase={progress(run, activity.status, offline, waiting)} />
      )}
      {!!run.error && (
        <Notice error>
          {/\bjson\b|[{}]/i.test(run.error)
            ? config.scenarioPath
              ? "The scenario failed. Check the scenario file and worker."
              : "This run failed. Check the research thread for details."
            : run.error}
        </Notice>
      )}
      <Explorer run={run} scroll={scroll} />
      <RunSettings run={run} settings={settings} visible={details} onClose={() => setDetails(false)} />
    </>
  );
}

const layout = StyleSheet.create({
  block: { gap: 8 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 },
});
