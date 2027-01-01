import { useMemo, useState, type ReactNode } from "react";
import { SectionList, StyleSheet, Text, View } from "react-native";
import {
  todayListLimit,
  todaySections,
  todayToggleLabel,
  type TodaySection,
} from "@canopy/client-state/discovery/today-sections";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { Alert, Button, IconButton, Notice, ScreenHeader } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { ScreenFrame, useContentInsets, useContentPadding } from "../../ui/ScreenFrame";
import { styles, useColors, useTypography } from "../../ui/theme";
import { DecisionsSheet } from "../decisions/DecisionsSheet";
import { useDiscovery } from "../explore/actions";
import { SidebarToggle } from "../navigation/SidebarToggle";
import { useDevicePreferences } from "../settings/device-preferences";
import { useOpenSettingsSection } from "../settings/navigation";
import type { Activity, Upcoming } from "./activity";
import { AddPriority } from "./AddPriority";
import type { MobilePlan } from "./store";
import { CardCell, CardHeader } from "./TodayCard";
import { ActivityRow, UpcomingRow } from "./TodayRows";
import { PriorityHeader, PriorityRow, usePriorities } from "./TodaySheet";
import type { Priority } from "./usePlanThreads";
import { useToday, type Today } from "./useToday";

type Row = Priority | Activity | Upcoming;

type Priorities = ReturnType<typeof usePriorities>;

interface Section {
  key: TodaySection;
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
  const type = useTypography();

  const { weekday, calendar } = useMemo(() => {
    const date = new Date(`${day}T12:00:00`);

    return {
      weekday: date.toLocaleDateString("en", { weekday: "long" }),
      calendar: date.toLocaleDateString("en", { month: "long", day: "numeric" }),
    };
  }, [day]);

  const { activity, disconnected, hasDraft, resume, reconnect, loading, failure, retry, retrying, partial } = today;

  return (
    <View style={layout.header}>
      <View style={[styles.row, layout.heading]}>
        <View accessible accessibilityRole="header" style={{ maxWidth: "100%" }}>
          <Text style={[styles.heading, { color: c.text }]}>{weekday}</Text>
          <Text style={[type.small, { color: c.muted }]}>{calendar}</Text>
        </View>
        <Button
          title={hasDraft ? "Continue draft" : "Start a thread"}
          icon={hasDraft ? "pencil-square" : "plus"}
          variant="primary"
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

function buildSections(today: Today, priorities: Priorities, expanded: Set<TodaySection>, decisions: () => void) {
  const { activity, upcoming, showBots, loading, failure } = today;
  const sections: Section[] = [];
  const empty = (message: string) => (loading || failure ? "" : message);

  function add(key: TodaySection, rows: readonly Row[], message: string, action?: ReactNode, when?: Section["when"]) {
    const data = expanded.has(key) ? rows : rows.slice(0, todayListLimit);
    const detail = !rows.length && message ? <Notice>{message}</Notice> : null;
    sections.push({ key, data, total: rows.length, action, detail, when });
  }

  if (activity) {
    add(
      "attention",
      activity.attention,
      empty("No pending decisions."),
      <Button title="Open decisions" size="sm" variant="text" multiline reserveTouchTarget onPress={decisions} />,
    );
    add("working", activity.working, empty(showBots ? "No agents or bots are working." : "No agents are working."));
    add("completed", activity.completed, empty("No replies yet today."), undefined, "time");
  }

  sections.push({
    key: "plan",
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

    add("upcoming", upcoming, message, <ScheduleAction today={today} />);
  }

  if (activity) add("unfinished", activity.unfinished, empty("No drafts or interrupted turns."), undefined, "age");

  return sections;
}

function TodayContent({ store }: { store: MobilePlan }) {
  const { openThread } = useLayout();
  const priorities = usePriorities(store);
  const { day, plan } = priorities;
  const today = useToday(plan, day);
  const [decisions, setDecisions] = useState(false);
  const [expanded, setExpanded] = useState(new Set<TodaySection>());
  const padding = useContentPadding();
  const insets = useContentInsets();
  const c = useColors();
  const sections = buildSections(today, priorities, expanded, () => setDecisions(true));

  function more({ key, total }: Section) {
    if (total <= todayListLimit) return null;
    const all = expanded.has(key);

    return (
      <CardCell last>
        <View style={[layout.footer, { borderTopColor: c.line }]}>
          <Button
            icon={all ? "arrow-up" : "chevron-down"}
            title={all ? "Show fewer" : "Show all"}
            label={todayToggleLabel(key, total, all)}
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
        </View>
      </CardCell>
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
        renderSectionHeader={({ section }) => (
          <CardHeader
            section={section.key}
            count={section.total}
            action={section.action}
            detail={section.detail}
            empty={!section.data.length}
          />
        )}
        renderSectionFooter={({ section }) => more(section)}
        renderItem={({ item, index, section }) => (
          <CardCell last={index === section.data.length - 1 && section.total <= todayListLimit}>
            {"entry" in item ? (
              <PriorityRow row={item} index={index} plan={plan} change={store.change} onOpen={openThread} />
            ) : "threadId" in item ? (
              <UpcomingRow {...item} day={day} canEdit={today.canEdit} canCreate={today.canCreate} />
            ) : (
              <ActivityRow
                {...item}
                day={day}
                tone={todaySections[section.key].tone}
                when={section.when}
                resume={item.kind === "draft" ? today.resume : undefined}
              />
            )}
          </CardCell>
        )}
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
  footer: { alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth },
  heading: { flexWrap: "wrap", justifyContent: "space-between", minHeight: 32, rowGap: 0 },
});
