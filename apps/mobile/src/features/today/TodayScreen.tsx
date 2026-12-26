import { useMemo, useState, type ReactNode } from "react";
import { SectionList, StyleSheet, Text, View } from "react-native";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { Alert, Button, IconButton, Notice, ScreenHeader } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { ScreenFrame, useContentInsets, useContentPadding } from "../../ui/ScreenFrame";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { DecisionsSheet } from "../decisions/DecisionsSheet";
import { useDiscovery } from "../explore/actions";
import { SidebarToggle } from "../navigation/SidebarToggle";
import { useDevicePreferences } from "../settings/device-preferences";
import { useOpenSettingsSection } from "../settings/navigation";
import type { Activity, Upcoming } from "./activity";
import { AddPriority } from "./AddPriority";
import type { MobilePlan } from "./store";
import { ActivityRow, UpcomingRow } from "./TodayRows";
import { PriorityHeader, PriorityRow, usePriorities } from "./TodaySheet";
import type { Priority } from "./usePlanThreads";
import { useToday, type Today } from "./useToday";

const limit = 4;

type Row = Priority | Activity | Upcoming;

type Priorities = ReturnType<typeof usePriorities>;

interface Section {
  key: string;
  title: string;
  data: readonly Row[];
  total: number;
  action?: ReactNode;
  detail?: ReactNode;
  when?: "time" | "age";
}

function TodayOptions() {
  const { view, viewLoaded, setView } = useDevicePreferences();
  const [open, setOpen] = useState(false);
  const anchor = usePickerAnchor();
  const label = view.showTodayView ? "Hide Today shortcut" : "Show Today shortcut";

  return (
    <>
      <IconButton
        ref={anchor}
        icon="ellipsis-horizontal"
        disabled={!viewLoaded}
        label="Today options"
        onPress={() => setOpen(true)}
      />
      <PickerSheet
        anchor={anchor}
        visible={open}
        title="Today options"
        sections={[{ options: [{ value: "toggle", label }] }]}
        note="You can always open Today from Tools."
        onSelect={() => setView({ showTodayView: !view.showTodayView })}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

function SummaryHeader({ today, day }: { today: Today; day: string }) {
  const c = useColors();
  const { open } = useLayout();

  const date = useMemo(
    () => new Date(`${day}T12:00:00`).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" }),
    [day],
  );

  const { activity, disconnected, hasDraft, resume, reconnect, loading, failure, retry, retrying, partial } = today;

  return (
    <View style={layout.header}>
      <View style={[styles.row, layout.heading]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: c.text, maxWidth: "100%" }]}>
          {date}
        </Text>
        <Button
          title={hasDraft ? "Continue draft" : "Start a thread"}
          size="sm"
          reserveTouchTarget
          multiline
          onPress={hasDraft ? resume : () => open("/new-thread")}
        />
      </View>
      {disconnected ? (
        <Alert tone="warning" actions={<Button title="Retry" onPress={reconnect} />}>
          Reconnect to see activity.
        </Alert>
      ) : !activity ? (
        <Notice>Loading activity…</Notice>
      ) : failure ? (
        <Alert tone="error" actions={<Button title="Retry" onPress={retry} busy={retrying} />}>
          {failure}
        </Alert>
      ) : loading ? (
        <Notice>{today.showBots ? "Loading bots…" : "Loading activity…"}</Notice>
      ) : partial ? (
        <Notice>Only connected computers show activity here.</Notice>
      ) : null}
    </View>
  );
}

function SectionHeading({ section }: { section: Section }) {
  const c = useColors();
  const type = useTypography();
  const { title, action, total, detail } = section;

  return (
    <View style={layout.section}>
      <View style={[styles.row, layout.heading]}>
        <Text
          accessibilityRole="header"
          style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text, maxWidth: "100%" }]}
        >
          {title}
          {total > 0 && <Text style={[type.small, { color: c.muted }]}> {total.toLocaleString()}</Text>}
        </Text>
        {action}
      </View>
      {detail}
    </View>
  );
}

function ScheduleAction({ today }: { today: Today }) {
  const { schedule } = useDiscovery();
  const settings = useOpenSettingsSection();

  if (today.scheduleError)
    return (
      <Button
        title="Retry"
        label="Retry loading scheduled tasks"
        variant="text"
        size="sm"
        reserveTouchTarget
        busy={today.refreshing}
        onPress={today.retryTasks}
      />
    );

  if (!today.tasks) return null;

  if (!today.upcoming.length && today.canCreate)
    return (
      <Button
        title="Schedule a task"
        size="sm"
        variant="text"
        reserveTouchTarget
        multiline
        onPress={() => schedule({})}
      />
    );

  return (
    <Button
      title="Manage tasks"
      size="sm"
      variant="text"
      reserveTouchTarget
      multiline
      onPress={() => settings("schedules")}
    />
  );
}

function todaySections(today: Today, priorities: Priorities, expanded: Set<string>, decisions: () => void) {
  const { activity, upcoming, showBots, loading, failure } = today;
  const sections: Section[] = [];
  const empty = (message: string) => (loading || failure ? "" : message);

  function add(
    key: string,
    title: string,
    rows: readonly Row[],
    message: string,
    action?: ReactNode,
    when?: Section["when"],
  ) {
    const data = expanded.has(key) ? rows : rows.slice(0, limit);
    const detail = !rows.length && message ? <Notice>{message}</Notice> : null;
    sections.push({ key, title, data, total: rows.length, action, detail, when });
  }

  if (activity) {
    add(
      "attention",
      "Needs your attention",
      activity.attention,
      empty("No pending decisions."),
      <Button title="Open decisions" size="sm" variant="text" multiline reserveTouchTarget onPress={decisions} />,
    );
    add(
      "working",
      "In progress",
      activity.working,
      empty(showBots ? "No agents or bots are working." : "No agents are working."),
    );
    add("completed", "Completed", activity.completed, empty("No replies yet today."), undefined, "time");
  }

  sections.push({
    key: "plan",
    title: "Priorities",
    total: 0,
    data: priorities.ready ? priorities.rows : [],
    action: priorities.ready && activity && <AddPriority priorities={priorities} places={today.places} />,
    detail: <PriorityHeader priorities={priorities} />,
  });

  if (activity && today.schedules) {
    const message = today.scheduleError
      ? "Couldn’t load scheduled tasks."
      : today.tasks
        ? "No upcoming tasks."
        : "Loading scheduled tasks…";

    add("upcoming", "Coming up", upcoming, message, <ScheduleAction today={today} />);
  }

  if (activity)
    add(
      "unfinished",
      "Continue working",
      activity.unfinished,
      empty("No drafts or interrupted turns."),
      undefined,
      "age",
    );

  return sections;
}

function TodayContent({ store }: { store: MobilePlan }) {
  const { openThread } = useLayout();
  const priorities = usePriorities(store);
  const { day, plan } = priorities;
  const today = useToday(plan, day);
  const [decisions, setDecisions] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string>());
  const padding = useContentPadding();
  const insets = useContentInsets();
  const sections = todaySections(today, priorities, expanded, () => setDecisions(true));

  function more({ key, total, title }: Section) {
    if (total <= limit) return null;
    const all = expanded.has(key);

    return (
      <Button
        title={all ? "Show fewer" : "Show all"}
        label={all ? `Show fewer, ${title}` : `Show all ${total}, ${title}`}
        variant="text"
        size="sm"
        reserveTouchTarget
        multiline
        onPress={() => {
          const next = new Set(expanded);

          if (all) next.delete(key);
          else next.add(key);
          setExpanded(next);
        }}
      />
    );
  }

  return (
    <>
      <SectionList<Row, Section>
        sections={sections}
        style={styles.fill}
        contentContainerStyle={[styles.page, layout.content, padding]}
        scrollIndicatorInsets={insets}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        stickySectionHeadersEnabled={false}
        initialNumToRender={16}
        windowSize={5}
        maxToRenderPerBatch={10}
        ListHeaderComponent={<SummaryHeader today={today} day={day} />}
        keyExtractor={(item) => ("entry" in item ? item.entry.id : item.rowId)}
        renderSectionHeader={({ section }) => <SectionHeading section={section} />}
        renderSectionFooter={({ section }) => more(section)}
        renderItem={({ item, index, section }) => {
          if ("entry" in item)
            return <PriorityRow row={item} index={index} plan={plan} change={store.change} onOpen={openThread} />;

          if ("threadId" in item)
            return <UpcomingRow {...item} day={day} canEdit={today.canEdit} canCreate={today.canCreate} />;

          return (
            <ActivityRow
              {...item}
              day={day}
              when={section.when}
              resume={item.kind === "draft" ? today.resume : undefined}
            />
          );
        }}
      />
      {decisions && <DecisionsSheet onClose={() => setDecisions(false)} />}
    </>
  );
}

export function TodayScreen() {
  const { today } = useSession();
  const { wide } = useLayout();

  return (
    <ScreenFrame
      header={<ScreenHeader title="Today" left={wide ? <SidebarToggle /> : undefined} right={<TodayOptions />} />}
    >
      {today && <TodayContent store={today} />}
    </ScreenFrame>
  );
}

const layout = StyleSheet.create({
  content: { gap: 0 },
  header: { gap: 8 },
  section: { marginTop: 20, gap: 4 },
  heading: { flexWrap: "wrap", justifyContent: "space-between", minHeight: 32, rowGap: 0 },
});
