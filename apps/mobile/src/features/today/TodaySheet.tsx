import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { localDay, maxTarget, type DailyPlan, type PlanChange, type PlanEntry } from "@canopy/client-state/today-plan";
import type { ui } from "@canopy/contracts";
import { useLayout } from "../../state/layout";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { Alert, Button, EmptyState, IconButton, Notice, Sheet } from "../../ui/components";
import { PickerSheet, type PickerOption } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { styles, useColors } from "../../ui/theme";
import { SheetDragContext } from "../../ui/SheetDragArea";
import { useTimeLabel } from "../../ui/time";
import { usePlanThreads } from "./usePlanThreads";
import type { MobilePlan } from "./store";

type Change = (action: PlanChange) => void;

function Target({ plan, count, change }: { plan: DailyPlan; count: number; change: Change }) {
  const c = useColors();
  const over = count - plan.limit;

  return (
    <View style={[styles.row, { flexWrap: "wrap" }]}>
      <View style={{ flex: 1, minWidth: 100 }}>
        <Text style={[styles.label, { color: c.text }]}>Daily target</Text>
        <Text style={[styles.meta, { color: over > 0 ? c.warning : c.muted }]}>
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
        <Text style={[styles.label, { minWidth: 30, color: c.text, textAlign: "center" }]}>{plan.limit}</Text>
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
  index,
  plan,
  disabled,
  change,
}: {
  entry: PlanEntry;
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
      { value: "complete", label: entry.done ? "Reopen priority" : "Mark as done", icon: "check" },
      { value: "defer", label: "Move to tomorrow", icon: "calendar-days", disabled },
    );
  } else options.push({ value: "add", label: "Move to today", icon: "calendar-days", disabled });

  for (const direction of [-1, 1] as const) {
    const up = direction < 0;
    options.push({
      value: up ? "up" : "down",
      label: up ? "Move up" : "Move down",
      icon: up ? "arrow-up" : "arrow-down",
      disabled: plan.entries[index + direction]?.day !== day,
    });
  }

  return (
    <>
      <IconButton ref={anchor} icon="ellipsis-horizontal" label="Manage priority" onPress={() => setOpen(true)} />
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

function PriorityRow({
  entry,
  index,
  plan,
  change,
  onOpen,
  thread,
  status,
  loading,
}: {
  entry: PlanEntry;
  index: number;
  plan: DailyPlan;
  change: Change;
  onOpen: () => void;
  thread: ui.Thread | undefined;
  status: string | undefined;
  loading: boolean;
}) {
  const c = useColors();
  const { projects } = useOverview();
  const project = projects.find((p) => p.id === thread?.projectId);
  const title = thread ? thread.title || "Untitled thread" : loading ? "Loading thread…" : "Thread unavailable";
  const detail = [entry.done && "Done", project?.name, status].filter(Boolean).join(" · ");

  return (
    <View style={[styles.row, { borderTopWidth: 1, borderTopColor: c.line, gap: 4 }]}>
      <Pressable
        accessibilityRole="button"
        disabled={!thread}
        onPress={onOpen}
        style={({ pressed }) => ({
          minHeight: 48,
          minWidth: 0,
          flex: 1,
          paddingVertical: 10,
          justifyContent: "center",
          backgroundColor: pressed ? c.pressed : "transparent",
        })}
      >
        <Text numberOfLines={2} style={[styles.body, { color: status || entry.done ? c.muted : c.text }]}>
          {title}
        </Text>
        {!!detail && (
          <Text numberOfLines={2} style={[styles.meta, { color: c.muted }]}>
            {detail}
          </Text>
        )}
      </Pressable>
      <PriorityMenu entry={entry} index={index} plan={plan} disabled={!thread || !!status} change={change} />
    </View>
  );
}

function PlanContent({ store, onOpen }: { store: MobilePlan; onOpen: (id: string) => void }) {
  const { plan, status } = useSyncExternalStore(store.subscribe, store.snapshot);
  const day = useTimeLabel((now) => localDay(new Date(now)), true);
  const { close } = useContext(SheetDragContext);
  const { rows, loaded, retrying, retry } = usePlanThreads(plan);
  const c = useColors();
  useEffect(() => store.change(), [store, day]);

  if (status === "loading" || !loaded) return <Notice>Loading priorities…</Notice>;

  if (status === "readError")
    return (
      <Alert tone="error" actions={<Button title="Try again" onPress={store.retry} />}>
        Could not open your plan. Check your device storage and try again.
      </Alert>
    );

  const count = rows.filter(
    (row) => row.entry.day === plan.date && !row.entry.done && row.thread && !row.status,
  ).length;

  const missing = rows.some((row) => !row.thread && !row.status);

  return (
    <>
      {status === "writeError" && (
        <Alert tone="error" actions={<Button title="Try again" onPress={store.retry} />}>
          Could not save your plan. Check your device storage and try again.
        </Alert>
      )}
      <Target count={count} plan={plan} change={store.change} />
      {!rows.some((row) => row.entry.day === plan.date) && (
        <EmptyState title="No priorities today" description="Hold a thread and choose Add to today." />
      )}
      <View>
        {rows.map((row, index) => (
          <View key={row.entry.id}>
            {row.entry.day !== plan.date && row.entry.day !== rows[index - 1]?.entry.day && (
              <Text accessibilityRole="header" style={[styles.label, { color: c.text, paddingVertical: 12 }]}>
                {row.entry.day === plan.next ? "Tomorrow" : row.entry.day}
              </Text>
            )}
            <PriorityRow
              {...row}
              index={index}
              plan={plan}
              change={store.change}
              onOpen={() => {
                onOpen(row.entry.id);
                close();
              }}
            />
          </View>
        ))}
      </View>
      {missing && retry && <Button title="Refresh threads" busy={retrying} onPress={retry} />}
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
