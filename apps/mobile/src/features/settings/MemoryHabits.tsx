import { useState } from "react";
import { Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { count } from "@canopy/domain/usage-report";
import { useSession } from "../../state/session";
import { Button, IconButton, Notice } from "../../ui/components";
import { SkeletonScope } from "../../ui/Skeleton";
import { useColors, useTypography } from "../../ui/theme";
import { useDateTime } from "./display";
import { MemoryHabitReview, type SuggestionDecision } from "./MemoryHabitReview";
import { MemoryReflectionSheet } from "./MemoryReflectionSheet";
import { MemorySuggestions } from "./MemorySuggestions";
import type { SettingsApi } from "./resource";
import { SettingsGroup, SettingsRow } from "./SettingsGroup";
import { SettingsSkeletonRows } from "./SettingsSkeleton";
import { MEMORY_HABITS, usesNote, type MemorySuggestion, type useMemoryHabits } from "./memory-habits";

const defaultSettings = create(ui.MemoryReflectionSettingsSchema, { intervalMinutes: 1440 });

type HabitsSheet = { kind: "settings" } | MemorySuggestion;

function resolveSuggestion(api: SettingsApi, target: MemorySuggestion, decision: SuggestionDecision) {
  const approve = decision.kind !== "reject";
  const body = decision.kind === "edit" ? decision.body : "";

  if (target.kind === "note") {
    return api.resolveMemoryNoteSuggestion({
      suggestionId: target.suggestion.id,
      expectedNoteRevision: target.suggestion.note.revision,
      approve,
      body,
      confirmDelete: decision.kind === "delete",
    });
  }

  return api.resolveMemoryHabit({
    habitId: target.suggestion.id,
    expectedRevision: target.suggestion.revision,
    expectedNoteRevision: target.suggestion.noteRevision,
    approve,
    rule: body,
  });
}

function isCurrent(snapshot: ui.MemoryHabitsSnapshot, target: MemorySuggestion) {
  if (target.kind === "note") {
    return snapshot.noteSuggestions.some(
      ({ id, note }) => id === target.suggestion.id && note?.revision === target.suggestion.note.revision,
    );
  }

  return snapshot.suggestions.some(
    ({ id, revision, noteRevision }) =>
      id === target.suggestion.id &&
      revision === target.suggestion.revision &&
      noteRevision === target.suggestion.noteRevision,
  );
}

export function MemoryHabits({
  resource,
  onNotesChanged,
}: {
  resource: ReturnType<typeof useMemoryHabits>;
  onNotesChanged: () => void;
}) {
  const { client, queries } = useSession();
  const focused = useIsFocused();
  const [sheet, setSheet] = useState<HabitsSheet>();

  const snapshot = resource.data;

  if (snapshot === null || !client) return null;
  const settings = snapshot?.settings ?? defaultSettings;
  const initialLoading = !resource.loaded && !resource.error;
  const reload = () => resource.reload().catch(() => undefined);
  const close = () => setSheet((current) => (current === sheet ? undefined : current));

  async function save(draft: ui.MemoryReflectionSettings) {
    if (!client || !snapshot) return;
    const saved = await client.api.updateMemoryReflection({ settings: draft });
    queries.set<ui.MemoryHabitsSnapshot | null>(MEMORY_HABITS, (current) => {
      const latest = current ?? snapshot;

      if ((latest.settings?.revision ?? 0) > saved.revision) return latest;

      // Drop quoted messages immediately, even if the follow-up read fails.
      const noteSuggestions =
        saved.reviewThreadHistory === false
          ? latest.noteSuggestions.filter((item) => !item.threadEvidence)
          : latest.noteSuggestions;

      return { ...latest, settings: saved, noteSuggestions };
    });
    void reload();
  }

  async function resolve(target: MemorySuggestion, decision: SuggestionDecision) {
    if (!client || !snapshot) return;
    await resolveSuggestion(client.api, target, decision);
    queries.set<ui.MemoryHabitsSnapshot | null>(MEMORY_HABITS, (current) => {
      const latest = current ?? snapshot;

      if (target.kind === "habit") {
        return { ...latest, suggestions: latest.suggestions.filter(({ id }) => id !== target.suggestion.id) };
      }

      // Editing or deleting a note also invalidates proposals that used it as evidence.
      const noteSuggestions = latest.noteSuggestions.filter(
        (item) =>
          item.id !== target.suggestion.id && (decision.kind === "reject" || !usesNote(item, target.suggestion.note)),
      );

      return { ...latest, noteSuggestions };
    });
    void reload();

    if (decision.kind !== "reject") onNotesChanged();
  }

  return (
    <>
      <SkeletonScope loading={initialLoading}>
        <SettingsGroup
          title="Habits"
          actions={
            snapshot && !resource.error ? (
              <IconButton
                icon="arrow-path"
                label="Refresh habits"
                busy={resource.loading}
                onPress={() => void reload()}
              />
            ) : undefined
          }
        >
          {snapshot ? (
            <SettingsRow
              title={snapshot.noteReview ? "Scheduled checks" : "Learn from repeated requests"}
              description={
                snapshot.noteReview
                  ? "Canopy suggests habits and flags conflicting, repetitive or outdated notes."
                  : "Canopy suggests habits based on messages in selected projects."
              }
              control={<Button title="Configure habits" multiline onPress={() => setSheet({ kind: "settings" })} />}
            />
          ) : initialLoading ? (
            <SettingsSkeletonRows rows={1} controls />
          ) : null}
          {snapshot && <ReflectionStatus settings={settings} usage={snapshot.usage} review={snapshot.noteReview} />}
          {resource.error && (
            <View style={{ gap: 8 }}>
              <Notice error>Could not load habits. Check the connection.</Notice>
              <Button title="Retry" busy={resource.loading} onPress={() => void reload()} />
            </View>
          )}
        </SettingsGroup>
      </SkeletonScope>
      {snapshot && <MemorySuggestions snapshot={snapshot} onOpen={setSheet} />}
      {snapshot && sheet?.kind === "settings" && (
        <MemoryReflectionSheet
          settings={settings}
          snapshot={snapshot}
          onSave={save}
          onReload={reload}
          onClose={close}
        />
      )}
      {snapshot && sheet && sheet.kind !== "settings" && (sheet.kind === "habit" || snapshot.noteReview) && (
        <MemoryHabitReview
          key={`${sheet.kind}:${sheet.suggestion.id}`}
          visible={focused}
          target={sheet}
          outdated={!isCurrent(snapshot, sheet)}
          onResolve={(decision) => resolve(sheet, decision)}
          onConflict={() => {
            void reload();
            onNotesChanged();
          }}
          onClose={close}
        />
      )}
    </>
  );
}

const checkStates = new Map([
  ["running", "Checking…"],
  ["completed", "Completed"],
  ["succeeded", "Completed"],
  ["empty", "No eligible messages"],
  ["deferred", "Postponed"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
  ["unknown", "Result unavailable"],
]);

function ReflectionStatus({
  settings,
  usage,
  review,
}: {
  settings: ui.MemoryReflectionSettings;
  usage?: ui.MemoryReflectionUsage;
  review?: ui.MemoryNoteReview;
}) {
  const date = useDateTime();
  const c = useColors();
  const type = useTypography();

  const lastCheck = [settings.lastRunAt && date(settings.lastRunAt.seconds), checkStates.get(settings.lastRunState)]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={{ gap: 4 }} accessibilityLiveRegion="polite">
      <Text style={[type.meta, { color: c.muted }]}>
        {settings.enabled
          ? settings.nextRunAt
            ? `Next habit check ${date(settings.nextRunAt.seconds)}`
            : "Habit checks on"
          : "Habit checks off"}
      </Text>
      {!!lastCheck && <Text style={[type.meta, { color: c.muted }]}>Last habit check {lastCheck}</Text>}
      {review && <NoteReviewStatus review={review} enabled={settings.reviewNotes ?? false} />}
      <Text style={[type.meta, { color: c.muted }]}>
        Last 30 days · {usage ? formatUsage(usage) : "Usage unavailable"}
      </Text>
    </View>
  );
}

function reviewState(review: ui.MemoryNoteReview, enabled: boolean) {
  if (!enabled) return "Note reviews off";

  switch (review.state) {
    case "running":
      return "Reviewing notes…";
    case "unavailable":
      return "Note review paused. Connect a worker that supports the selected model or choose another model.";
    case "completed":
      return "Note review finished";
    case "empty":
      return "No memory notes to review";
    case "":
      return "Waiting to review notes";
    default:
      return "Note reviews on";
  }
}

function NoteReviewStatus({ review, enabled }: { review: ui.MemoryNoteReview; enabled: boolean }) {
  const c = useColors();
  const type = useTypography();
  const date = useDateTime();
  const style = [type.meta, { color: c.muted }];
  const { checked, total, skipped, failed, lastRunAt, nextRunAt } = review;

  return (
    <View style={{ gap: 4 }}>
      <Text style={style}>{reviewState(review, enabled)}</Text>
      {total > 0 && (
        <Text style={[style, { fontVariant: ["tabular-nums"] }]}>
          Model reviewed {checked.toLocaleString()} of {total.toLocaleString()} · Skipped {skipped.toLocaleString()} ·
          Failed {failed.toLocaleString()}
        </Text>
      )}
      {skipped > 0 && (
        <Text style={style}>
          Canopy can skip sensitive notes, notes that change during review and notes from disabled modules.
        </Text>
      )}
      {failed > 0 && enabled && (
        <Text style={style}>Failures include invalid model responses. Canopy tries again at the next review.</Text>
      )}
      {lastRunAt && <Text style={style}>Last note review started {date(lastRunAt.seconds)}</Text>}
      {enabled && nextRunAt && (
        <Text style={style}>
          {review.state === "unavailable"
            ? `Next attempt ${date(nextRunAt.seconds)}`
            : `Next note review ${date(nextRunAt.seconds)}`}
        </Text>
      )}
    </View>
  );
}

const dollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 });

function formatUsage({ attempts, inputTokens, outputTokens, reportedCostUsd }: ui.MemoryReflectionUsage) {
  const tokens = inputTokens + outputTokens;
  const attemptCount = `${count(BigInt(attempts))} ${attempts === 1 ? "attempt" : "attempts"}`;

  const reportedTokens = tokens
    ? `${count(tokens)} reported ${tokens === 1n ? "token" : "tokens"}`
    : "No reported tokens";

  if (reportedCostUsd === undefined) return `${attemptCount} · ${reportedTokens}`;

  const amount =
    reportedCostUsd > 0 && reportedCostUsd < 0.0001 ? `<${dollars.format(0.0001)}` : dollars.format(reportedCostUsd);

  return `${attemptCount} · ${reportedTokens} · ${amount} reported cost`;
}
