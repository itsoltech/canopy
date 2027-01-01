import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { localDay } from "@canopy/client-state/today-plan";
import { formatRelative } from "@canopy/domain/format";
import type { Tone } from "@canopy/domain/status-look";
import { threadSourceIcons } from "@canopy/ui/thread-row";
import { useLayout } from "../../state/layout";
import { Button } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { ProjectMark } from "../../ui/ProjectMark";
import { toneColors } from "../../ui/tone";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useTimeLabel } from "../../ui/time";
import { useDiscovery } from "../explore/actions";
import { useClock } from "../settings/display";
import type { Activity, Upcoming } from "./activity";

interface ActivityProps extends Activity {
  tone: Tone;
  when?: "time" | "age";
  day: string;
  resume?: () => void;
}

export const ActivityRow = memo(function ActivityRow({
  kind,
  id,
  title,
  at,
  label,
  preview,
  place,
  project,
  tone,
  when,
  day,
  resume,
}: ActivityProps) {
  const { openThread, open } = useLayout();
  const clock = useClock();
  const c = useColors();
  const type = useTypography();

  const look = toneColors(tone, c);
  const recent = !!at && when === "age";

  const age = useTimeLabel(
    (now) => (recent && now - at < 86_400_000 ? formatRelative(timestampFromMs(at), now) : ""),
    recent,
  );

  const time =
    !at || !when
      ? ""
      : when === "time"
        ? clock.time(new Date(at))
        : age || clock.day(new Date(at), new Date(`${day}T12:00:00`));

  function show() {
    if (kind === "thread") openThread(id);
    else if (kind === "bot") open({ pathname: "/bot/[id]", params: { id } });
    else resume?.();
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, label, time, place, preview].filter(Boolean).join(", ")}
      onPress={show}
      style={({ pressed }) => [
        layout.row,
        layout.activity,
        { borderTopColor: c.line, backgroundColor: pressed ? c.pressed : "transparent" },
      ]}
    >
      <View style={layout.content}>
        <View style={[styles.row, layout.headline]}>
          <Text
            numberOfLines={2}
            style={[type.body, weightedFont(type.body.fontFamily, "medium"), layout.destination, { color: c.text }]}
          >
            {title}
          </Text>
          {!!time && <Text style={[type.small, { color: c.muted, maxWidth: "100%" }]}>{time}</Text>}
        </View>
        {!!preview && (
          <Text numberOfLines={2} style={[type.small, { color: c.soft }]}>
            {preview}
          </Text>
        )}
        <View style={[styles.row, layout.metadata]}>
          <Text
            style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: look.text, maxWidth: "100%" }]}
          >
            {label}
          </Text>
          {!!place && (
            <View style={[styles.row, layout.place]}>
              {project ? (
                <ProjectMark project={project} />
              ) : kind !== "draft" ? (
                <Icon name={threadSourceIcons[kind]} size={14} />
              ) : null}
              <Text numberOfLines={2} style={[type.small, { color: c.muted, flexShrink: 1 }]}>
                {place}
              </Text>
            </View>
          )}
        </View>
      </View>
      <Icon name="chevron-right" size={14} color={c.icon} />
    </Pressable>
  );
});

interface UpcomingProps extends Upcoming {
  day: string;
  canEdit: boolean;
  canCreate: boolean;
}

export const UpcomingRow = memo(function UpcomingRow({
  rowId,
  title,
  at,
  threadId,
  destination,
  removed,
  day,
  canEdit,
  canCreate,
}: UpcomingProps) {
  const { schedule } = useDiscovery();
  const { openThread } = useLayout();
  const c = useColors();
  const type = useTypography();
  const clock = useClock();
  const date = new Date(at);
  const next = day === localDay(date) ? `Today, ${clock.time(date)}` : clock.messageTime(date);

  return (
    <View style={[layout.row, { borderTopColor: c.line }]}>
      <Text numberOfLines={2} style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
        {title}
      </Text>
      <View style={[styles.row, { gap: 4 }]}>
        <Icon name="clock" size={14} />
        <Text style={[type.small, { color: c.muted, flexShrink: 1 }]}>{next}</Text>
      </View>
      <View style={[styles.row, layout.actions]}>
        {threadId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={destination ? `Open thread, ${destination}` : "Open thread"}
            onPress={() => openThread(threadId)}
            style={({ pressed }) => [layout.link, { backgroundColor: pressed ? c.pressed : "transparent" }]}
          >
            <Text numberOfLines={2} style={[type.small, { color: c.text, textDecorationLine: "underline" }]}>
              {destination || "Open thread"}
            </Text>
          </Pressable>
        ) : (
          <Text numberOfLines={2} style={[type.small, layout.destination, { color: c.muted }]}>
            {destination}
          </Text>
        )}
        {!removed && canEdit && (
          <Button
            title="Edit"
            label={`Edit scheduled task “${title}”`}
            size="sm"
            reserveTouchTarget
            multiline
            variant="ghost"
            onPress={() => schedule({ editId: rowId })}
          />
        )}
        {!removed && canCreate && (
          <Button
            title="Duplicate"
            label={`Duplicate scheduled task “${title}”`}
            size="sm"
            reserveTouchTarget
            multiline
            variant="ghost"
            onPress={() => schedule({ duplicateId: rowId })}
          />
        )}
      </View>
      {removed && (
        <Text style={[type.small, { color: c.muted }]}>This worktree was removed. Continue in a new worktree.</Text>
      )}
    </View>
  );
});

const layout = StyleSheet.create({
  row: {
    minWidth: 0,
    minHeight: 48,
    gap: 2,
    justifyContent: "center",
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  activity: { flexDirection: "row", alignItems: "center", gap: 8 },
  content: { flex: 1, minWidth: 0, gap: 4 },
  metadata: { flexWrap: "wrap", columnGap: 12, rowGap: 4 },
  place: { maxWidth: "100%", gap: 6 },
  actions: { flexWrap: "wrap" },
  headline: { flexWrap: "wrap", alignItems: "baseline", rowGap: 0 },
  destination: { flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0 },
  link: { flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0, minHeight: 48, justifyContent: "center" },
});
