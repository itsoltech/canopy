import { memo, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { localDay, maxTarget, type DailyPlan, type PlanChange, type PlanEntry } from "@canopy/client-state/today-plan";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { Checkbox } from "../../ui/Checkbox";
import { Alert, Button, IconButton, Notice, Sheet } from "../../ui/components";
import { PickerSheet, type PickerOption } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { SheetDragContext } from "../../ui/SheetDragArea";
import { useTimeLabel } from "../../ui/time";
import { usePlanThreads, type Priority } from "./usePlanThreads";
import type { MobilePlan } from "./store";

type Change = (action: PlanChange) => void;

function Target({ plan, count, change }: { plan: DailyPlan; count: number; change: Change }) {
  const c = useColors();
  const type = useTypography();
  const over = count - plan.limit;

  return (
    <View style={[styles.row, { flexWrap: "wrap" }]}>
      <View style={{ flex: 1, minWidth: 100 }}>
        <Text style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>Daily target</Text>
        <Text style={[type.small, { color: over > 0 ? c.warning : c.muted }]}>
          {count} open{over > 0 ? ` · ${over} over target` : ""}
        </Text>
      </View>
      <View style={[styles.row, { gap: 0 }]}>
        <IconButton
          icon="minus"
          label="Decrease daily target"
          disabled={plan.limit === 1}
          onPress={() => change({ action: "target", value: plan.limit - 1 })}
        />
        <Text
          style={[
            type.body,
            weightedFont(type.body.fontFamily, "medium"),
            { minWidth: 30, color: c.text, textAlign: "center" },
          ]}
        >
          {plan.limit}
        </Text>
        <IconButton
          icon="plus"
          label="Increase daily target"
          disabled={plan.limit === maxTarget}
          onPress={() => change({ action: "target", value: plan.limit + 1 })}
        />
      </View>
    </View>
  );
}

type PriorityAction = "complete" | "defer" | "add" | "up" | "down" | "remove";

function PriorityMenu({
  entry,
  title,
  index,
  plan,
  disabled,
  change,
}: {
  entry: PlanEntry;
  title: string;
  index: number;
  plan: DailyPlan;
  disabled: boolean;
  change: Change;
}) {
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const { id, day } = entry;
  const options: PickerOption<PriorityAction>[] = [];

  if (day === plan.date) {
    options.push(
      { value: "complete", label: entry.done ? "Mark as unfinished" : "Mark as done", icon: "check" },
      { value: "defer", label: "Move to tomorrow", icon: "calendar-days", disabled },
    );
  } else options.push({ value: "add", label: "Move to today", icon: "calendar-days", disabled });

  const canMoveUp = plan.entries[index - 1]?.day === day;
  const canMoveDown = plan.entries[index + 1]?.day === day;

  if (canMoveUp || canMoveDown) {
    options.push(
      { value: "up", label: "Move up", icon: "arrow-up", disabled: !canMoveUp },
      { value: "down", label: "Move down", icon: "arrow-down", disabled: !canMoveDown },
    );
  }

  return (
    <>
      <IconButton
        ref={anchor}
        icon="ellipsis-horizontal"
        label={`Manage priority “${title}”`}
        onPress={() => setOpen(true)}
      />
      <PickerSheet<PriorityAction>
        title="Manage priority"
        anchor={anchor}
        visible={open}
        onClose={() => setOpen(false)}
        onSelect={(action) => {
          if (action === "complete") change({ action, id, done: !entry.done });
          else if (action === "up" || action === "down")
            change({ action: "move", id, direction: action === "up" ? -1 : 1 });
          else change({ action, id });
        }}
        sections={[{ options }, { options: [{ value: "remove", label: "Remove from plan", icon: "minus" }] }]}
      />
    </>
  );
}

export const PriorityRow = memo(function PriorityRow({
  row,
  index,
  plan,
  change,
  onOpen,
}: {
  row: Priority;
  index: number;
  plan: DailyPlan;
  change: Change;
  onOpen: (id: string) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const { entry, thread, status, loading, project } = row;
  const title = thread ? thread.title || "Untitled thread" : loading ? "Loading thread…" : "Thread unavailable";
  const detail = status || project;
  const later = entry.day !== plan.date && entry.day !== plan.entries[index - 1]?.day;

  return (
    <>
      {later && (
        <Text
          accessibilityRole="header"
          style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text, paddingVertical: 12 }]}
        >
          {entry.day === plan.next ? "Tomorrow" : new Date(`${entry.day}T12:00:00`).toLocaleDateString()}
        </Text>
      )}
      <View style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line, gap: 4 }]}>
        {entry.day === plan.date && (
          <View style={{ width: 48 }}>
            <Checkbox
              label={`Mark “${title}” as ${entry.done ? "unfinished" : "done"}`}
              hideLabel
              checked={entry.done}
              onChange={(done) => change({ action: "complete", id: entry.id, done })}
            />
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[title, entry.done && "Done", project, status].filter(Boolean).join(", ")}
          disabled={!thread}
          accessibilityState={{ disabled: !thread }}
          onPress={() => onOpen(entry.id)}
          style={({ pressed }) => ({
            minHeight: 48,
            minWidth: 0,
            flex: 1,
            paddingVertical: 10,
            justifyContent: "center",
            backgroundColor: pressed ? c.pressed : "transparent",
          })}
        >
          <Text
            numberOfLines={2}
            style={[
              type.body,
              {
                color: status || entry.done ? c.muted : c.text,
                textDecorationLine: entry.done ? "line-through" : "none",
              },
            ]}
          >
            {title}
          </Text>
          {!!detail && (
            <Text numberOfLines={2} style={[type.small, { color: c.muted }]}>
              {detail}
            </Text>
          )}
        </Pressable>
        <PriorityMenu
          entry={entry}
          title={title}
          index={index}
          plan={plan}
          disabled={!thread || !!status}
          change={change}
        />
      </View>
    </>
  );
});

export function usePriorities(store: MobilePlan) {
  const { plan, status } = useSyncExternalStore(store.subscribe, store.snapshot);
  const day = useTimeLabel((now) => localDay(new Date(now)), true);
  const { rows, loaded, retrying, retry } = usePlanThreads(plan);
  useEffect(() => store.change(), [store, day]);

  const ready = loaded && (status === "ready" || status === "writeError");

  const count = rows.filter(
    ({ entry, thread, status }) => entry.day === plan.date && !entry.done && thread && !status,
  ).length;

  const missing = rows.some((row) => !row.thread && !row.status);

  return { store, day, plan, status, ready, rows, retrying, retry: missing ? retry : undefined, count };
}

export function PriorityHeader({
  priorities,
  sheet = false,
}: {
  priorities: ReturnType<typeof usePriorities>;
  sheet?: boolean;
}) {
  const { store, plan, status, ready, rows, count, retry, retrying } = priorities;

  if (status === "readError")
    return (
      <Alert tone="error" actions={<Button title="Try again" onPress={store.retry} />}>
        Could not open your plan. Check your device storage and try again.
      </Alert>
    );

  if (!ready) return <Notice>Loading priorities…</Notice>;

  return (
    <>
      {status === "writeError" && (
        <Alert tone="error" actions={<Button title="Try again" onPress={store.retry} />}>
          Could not save your plan. Check your device storage and try again.
        </Alert>
      )}
      <Target count={count} plan={plan} change={store.change} />
      {!rows.some((row) => row.entry.day === plan.date) && (
        <Notice>{sheet ? "Hold a thread and choose Add to today." : "No priorities for today."}</Notice>
      )}
      {retry && <Button title="Refresh threads" busy={retrying} onPress={retry} />}
    </>
  );
}

function PlanContent({ store, onOpen }: { store: MobilePlan; onOpen: (id: string) => void }) {
  const { close } = useContext(SheetDragContext);
  const priorities = usePriorities(store);

  function open(id: string) {
    onOpen(id);
    close();
  }

  return (
    <>
      <PriorityHeader priorities={priorities} sheet />
      {priorities.ready && (
        <View>
          {priorities.rows.map((row, index) => (
            <PriorityRow
              key={row.entry.id}
              row={row}
              index={index}
              plan={priorities.plan}
              change={store.change}
              onOpen={open}
            />
          ))}
        </View>
      )}
    </>
  );
}

export function TodaySheet({ onClose }: { onClose: () => void }) {
  const { today } = useSession();

  const { openThread } = useLayout();
  const destination = useRef<string | undefined>(undefined);

  function dismiss() {
    onClose();

    if (destination.current) openThread(destination.current);
  }

  return (
    <Sheet title="Today" visible onClose={dismiss}>
      {today && (
        <PlanContent
          store={today}
          onOpen={(id) => {
            destination.current = id;
          }}
        />
      )}
    </Sheet>
  );
}
