import { useContext, useMemo, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { ui } from "@canopy/contracts";
import { activityOf, byActivity } from "@canopy/domain/thread-activity";
import { visibleInThreadList } from "@canopy/client-state/sidebar-threads";
import { computerName } from "@canopy/domain/computer-presence";
import { useOverviewThreadStore } from "../../state/overview-threads";
import { Button, Notice, Sheet } from "../../ui/components";
import { PickerRow } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { SearchField } from "../../ui/SearchField";
import { SheetDragContext } from "../../ui/SheetDragArea";
import { toast } from "../../ui/toast-store";
import { useClock } from "../settings/display";
import { useDevicePreferences } from "../settings/device-preferences";
import type { Today } from "./useToday";
import type { usePriorities } from "./TodaySheet";

interface Props {
  priorities: ReturnType<typeof usePriorities>;
  places: Today["places"];
}

function available(thread: ui.Thread, places: Today["places"]) {
  return (
    !thread.deletedAt &&
    !thread.archivedAt &&
    thread.status !== "archived" &&
    !thread.worktree?.removedAt &&
    (!thread.nodeId || places.homes.has(thread.nodeId))
  );
}

function ThreadChoices({ priorities: { store, plan }, places }: Props) {
  const { close } = useContext(SheetDragContext);
  const threads = useOverviewThreadStore();
  const { includeAutoresearch } = useDevicePreferences().view;
  const clock = useClock();
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();

  const choices = useMemo(() => {
    const planned = new Set(plan.entries.map(({ id }) => id));

    return [...places.threads.values()]
      .filter(
        (thread) =>
          !planned.has(thread.id) && visibleInThreadList(thread, includeAutoresearch) && available(thread, places),
      )
      .sort(byActivity)
      .map((thread) => ({
        id: thread.id,
        label: thread.title || "Untitled thread",
        project: places.projects.get(thread.projectId),
        machine: thread.nodeId && computerName(places.homes.get(thread.nodeId)),
        at: activityOf(thread),
      }));
  }, [plan, places, includeAutoresearch]);

  const shown = useMemo(
    () =>
      search
        ? choices.filter(({ label, project, machine }) =>
            [label, project?.name || "No project", machine].join(" ").toLowerCase().includes(search),
          )
        : choices,
    [choices, search],
  );

  function select(id: string) {
    const thread = threads.latestThread(id);
    const current = store.snapshot();

    if (!thread || !available(thread, places) || current.plan.entries.some((entry) => entry.id === id)) return;
    store.change({ action: "add", id });
    close();

    if (store.snapshot().plan.entries.some((entry) => entry.id === id)) toast("Added to today");
  }

  return (
    <View style={layout.content}>
      <SearchField label="Search threads and projects" value={query} onChange={setQuery} />
      <FlatList
        data={shown}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        initialNumToRender={12}
        windowSize={5}
        ListEmptyComponent={<Notice>{search ? "No matching threads." : "No other threads to add."}</Notice>}
        renderItem={({ item }) => (
          <PickerRow
            option={{
              value: item.id,
              label: item.label,
              leading: item.project && <ProjectMark project={item.project} />,
              icon: "chat-bubble-left-right",
              description: [
                item.project?.name || "No project",
                item.machine,
                item.at && clock.messageTime(timestampDate(item.at)),
              ]
                .filter(Boolean)
                .join(" · "),
            }}
            selected={false}
            checkable={false}
            onPress={() => select(item.id)}
          />
        )}
      />
    </View>
  );
}

export function AddPriority(props: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        title="Add priority"
        icon="plus"
        size="sm"
        variant="text"
        multiline
        reserveTouchTarget
        onPress={() => setOpen(true)}
      />
      {open && (
        <Sheet title="Add a thread to today" visible scroll={false} onClose={() => setOpen(false)}>
          <ThreadChoices {...props} />
        </Sheet>
      )}
    </>
  );
}

const layout = StyleSheet.create({
  content: {
    flex: 1,
    minHeight: 0,
    alignSelf: "center",
    width: "100%",
    maxWidth: 600,
    paddingHorizontal: 20,
    paddingTop: 8,
    gap: 12,
  },
});
