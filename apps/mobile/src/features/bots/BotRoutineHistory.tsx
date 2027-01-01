import { routineClock } from "./routine-clock";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { bots } from "@canopy/contracts";
import { formatDuration } from "@canopy/domain/format";
import type { IconName } from "@canopy/ui/icons";
import { useSession } from "../../state/session";
import { Alert, Button, IconButton } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { Chevron, Expand } from "../../ui/MotionViews";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useDevicePreferences } from "../settings/device-preferences";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";

interface HistoryProps {
  botId: string;
  routine: bots.BotRoutine;
  onBack: () => void;
}

export function BotRoutineHistory({ botId, routine, onBack }: HistoryProps) {
  const { session } = useSession();

  return (
    <HistoryList
      key={JSON.stringify([session?.fingerprint, session?.deviceId, botId, routine.id])}
      botId={botId}
      routine={routine}
      onBack={onBack}
    />
  );
}

type Page = Pick<bots.ListBotRoutineRunsResponse, "runs" | "nextBefore">;

function mergeRuns(current: Page, page: Page, older: boolean): Page {
  if (older) return { runs: [...current.runs, ...page.runs], nextBefore: page.nextBefore };

  // Keep the older pages and their cursor only if the refreshed first page still joins them.
  const last = page.runs.at(-1);
  const overlap = last && page.nextBefore ? current.runs.findIndex((run) => run.id === last.id) : -1;

  if (overlap < 0 || overlap === current.runs.length - 1) return page;

  return { runs: [...page.runs, ...current.runs.slice(overlap + 1)], nextBefore: current.nextBefore };
}

function useRunHistory(botId: string, { id, updatedAt }: bots.BotRoutine) {
  const { client, active, online } = useSession();
  const connected = active && online ? client : null;
  const revision = `${updatedAt?.seconds}:${updatedAt?.nanos}`;
  const [request, setRequest] = useState({ client: connected, revision, before: "" });
  const [response, setResponse] = useState<{ page: Page; request: typeof request; failed: boolean }>();

  // Only a new routine revision or connection starts a fresh page. Conversation updates recreate the protobuf.
  if (request.revision !== revision || request.client !== connected) {
    setRequest({ client: connected, revision, before: "" });
  }

  useEffect(() => {
    const { client, before } = request;

    if (!client) return;
    const controller = new AbortController();
    const { signal } = controller;

    void client.api.listBotRoutineRuns({ botId, routineId: id, before }, { signal, timeoutMs: 15_000 }).then(
      (result) => {
        if (signal.aborted) return;
        setResponse((current) => ({
          page: current ? mergeRuns(current.page, result, !!before) : result,
          request,
          failed: false,
        }));
      },
      () => {
        if (signal.aborted) return;
        setResponse((current) => ({ page: current?.page ?? { runs: [], nextBefore: "" }, request, failed: true }));
      },
    );

    return () => controller.abort();
  }, [botId, id, request]);

  return {
    runs: response?.page.runs ?? [],
    nextBefore: response?.page.nextBefore ?? "",
    loading: response?.request !== request,
    failed: response?.request === request && response.failed,
    older: !!request.before,
    available: !!connected,
    load: (before = "") => setRequest({ client: connected, revision, before }),
  };
}

function HistoryList({ botId, routine, onBack }: HistoryProps) {
  const c = useColors();
  const type = useTypography();
  const { values } = useDevicePreferences();
  const { runs, nextBefore, loading, failed, older, load, available } = useRunHistory(botId, routine);
  const [expanded, setExpanded] = useState(() => new Map<string, boolean>());

  const toggle = useCallback((id: string, open: boolean) => {
    setExpanded((current) => new Map(current).set(id, open));
  }, []);

  const clock = useMemo(() => routineClock(routine.timezone, values.timeFormat), [routine.timezone, values.timeFormat]);

  const retry =
    failed && available ? (
      <Alert tone="error" actions={<Button title="Try again" onPress={() => load(older ? nextBefore : "")} />}>
        {older ? "Couldn’t load older runs." : "Couldn’t load run history."}
      </Alert>
    ) : undefined;

  return (
    <View style={s.content}>
      <View style={[styles.row, s.controls]}>
        <Button title="Routines" icon="chevron-left" variant="text" size="sm" reserveTouchTarget onPress={onBack} />
        <IconButton
          icon="arrow-path"
          label="Refresh run history"
          busy={available && loading && !older}
          disabled={!available || loading}
          onPress={() => load()}
        />
      </View>
      <FlatList
        data={runs}
        contentContainerStyle={s.list}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          <View style={s.header}>
            <Text
              accessibilityRole="header"
              style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
            >
              {routine.title}
            </Text>
            <Text style={[type.small, { color: c.muted }]}>
              {routine.scheduleText || routine.cron} ({routine.timezone})
            </Text>
            {!routine.enabled ? (
              <Text style={[type.small, { color: c.muted }]}>Paused</Text>
            ) : (
              routine.nextRunAt && (
                <Text style={[type.small, s.time, { color: c.muted }]}>
                  Next run {clock.format(timestampMs(routine.nextRunAt))}
                </Text>
              )
            )}
            {!!routine.instructions && (
              <SettingsDisclosure title="Instructions">
                <Text selectable style={[type.body, { color: c.text }]}>
                  {routine.instructions}
                </Text>
              </SettingsDisclosure>
            )}
            {!available ? (
              <Text style={[type.small, { color: c.muted }]}>Reconnect to load run history.</Text>
            ) : (
              !older && retry
            )}
          </View>
        }
        renderItem={({ item, index }) => (
          <RunRow run={item} clock={clock} open={expanded.get(item.id) ?? index === 0} onToggle={toggle} />
        )}
        ListEmptyComponent={
          available && !failed ? (
            <Text accessibilityLiveRegion="polite" style={[type.small, { color: c.muted }]}>
              {loading ? "Loading runs…" : "No runs yet"}
            </Text>
          ) : undefined
        }
        ListFooterComponent={
          older && failed ? (
            retry
          ) : nextBefore ? (
            <Button
              title="Show older runs"
              size="sm"
              variant="ghost"
              reserveTouchTarget
              disabled={!available || loading}
              busy={available && loading && older}
              onPress={() => load(nextBefore)}
            />
          ) : undefined
        }
      />
    </View>
  );
}

interface RunState {
  label: string;
  icon: IconName;
  color: "success" | "danger" | "sky" | "muted" | "warning";
}

const states = new Map<string, RunState>([
  ["completed", { label: "Completed", icon: "check-circle", color: "success" }],
  ["failed", { label: "Failed", icon: "exclamation-circle", color: "danger" }],
  ["running", { label: "Running", icon: "arrow-path", color: "sky" }],
  ["queued", { label: "Queued", icon: "clock", color: "muted" }],
  ["waiting", { label: "Waiting for you", icon: "clock", color: "warning" }],
  ["interrupted", { label: "Stopped", icon: "x-circle", color: "muted" }],
]);

const outcomes = new Map([
  ["denied", "Declined"],
  ["approved", "Approved"],
  ["expired", "Expired"],
  ["accepted", "Accepted"],
  ["unknown", "Unconfirmed"],
]);

function actionLabel(status: string) {
  return states.get(status)?.label ?? outcomes.get(status) ?? "Unknown status";
}

function preview(run: bots.BotRoutineRun) {
  const issue =
    run.status === "completed" &&
    run.actions.find((action) => action.status === "failed" || action.status === "unknown");

  return issue ? `${actionLabel(issue.status)} · ${issue.label}` : run.summary;
}

interface RowProps {
  run: bots.BotRoutineRun;
  clock: Intl.DateTimeFormat;
  open: boolean;
  onToggle: (id: string, open: boolean) => void;
}

const RunRow = memo(function RunRow({ run, clock, open, onToggle }: RowProps) {
  const type = useTypography();
  const c = useColors();
  const state = states.get(run.status);
  const at = run.startedAt ?? run.createdAt;
  const summary = !open && preview(run);
  const muted = [type.small, { color: c.muted }];

  return (
    <View style={[s.run, { borderColor: c.line }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => onToggle(run.id, !open)}
        style={({ pressed }) => [styles.row, s.summary, pressed && { backgroundColor: c.pressed }]}
      >
        <View style={styles.fill}>
          <View style={[styles.row, s.status]}>
            <Icon name={state?.icon ?? "clock"} color={state ? c[state.color] : c.muted} />
            <Text style={[type.chrome, weightedFont(type.chrome.fontFamily, "medium"), { color: c.text }]}>
              {state?.label ?? "Unknown status"}
            </Text>
            {run.followUp && <Text style={muted}>Follow-up</Text>}
          </View>
          <View style={s.details}>
            <Text style={[muted, s.time]}>
              {at && clock.format(timestampMs(at))}
              {run.startedAt &&
                run.finishedAt &&
                ` · ${formatDuration(timestampMs(run.finishedAt) - timestampMs(run.startedAt))}`}
            </Text>
            {!!summary && (
              <Text style={muted} numberOfLines={1}>
                {summary}
              </Text>
            )}
          </View>
        </View>
        <Chevron open={open} color={c.muted} />
      </Pressable>
      <Expand open={open} style={[s.details, s.result]}>
        <RunDetails run={run} />
      </Expand>
    </View>
  );
});

function RunDetails({ run }: { run: bots.BotRoutineRun }) {
  const c = useColors();
  const type = useTypography();

  return (
    <>
      {run.summary ? (
        <Text selectable style={[type.body, { color: c.text }]}>
          {run.summary}
        </Text>
      ) : (
        !run.actions.length && (
          <Text style={[type.small, { color: c.muted }]}>
            {run.finishedAt ? "No result recorded." : "No actions yet."}
          </Text>
        )
      )}
      {!!run.actions.length && (
        <View style={[s.actions, { borderColor: c.line }]}>
          {run.actions.map((action, index) => (
            <View key={index} style={[styles.row, s.action]}>
              <Text style={[type.small, styles.fill, { color: c.text }]}>{action.label}</Text>
              <Text style={[type.small, s.outcome, { color: action.status === "failed" ? c.danger : c.muted }]}>
                {actionLabel(action.status)}
              </Text>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

const s = StyleSheet.create({
  content: { flex: 1, width: "100%", maxWidth: 600, alignSelf: "center" },
  controls: { justifyContent: "space-between", paddingLeft: 20, paddingRight: 12 },
  list: { paddingHorizontal: 20, paddingBottom: 20 },
  header: { gap: 4, paddingBottom: 12 },
  time: { fontVariant: ["tabular-nums"] },
  run: { borderTopWidth: StyleSheet.hairlineWidth },
  summary: { paddingVertical: 12, borderRadius: 6 },
  status: { flexWrap: "wrap", rowGap: 2 },
  details: { paddingLeft: 24, gap: 4 },
  result: { paddingBottom: 16, gap: 12 },
  actions: { borderLeftWidth: 1, paddingLeft: 12, gap: 6 },
  action: { alignItems: "flex-start" },
  outcome: { maxWidth: "50%", textAlign: "right" },
});
