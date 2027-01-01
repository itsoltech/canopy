import { useState, useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import type { ui } from "@canopy/contracts";
import { threadGroupingAction } from "@canopy/client-state/sidebar-threads";
import { useDevicePreferences } from "../settings/device-preferences";
import { useSession } from "../../state/session";
import { TodaySheet } from "../today/TodaySheet";
import { Button, Field } from "../../ui/components";
import { Overlay } from "../../ui/Overlay";
import type { PickerSection } from "../../ui/Picker";
import { toast } from "../../ui/Toast";
import { useThreadActions, useThreadSnooze, type ThreadAction } from "./useThreadActions";
import { ThreadSnoozeSheet } from "./ThreadSnoozeSheet";
import { ItemComputerMove } from "../settings/ItemComputerMove";
import type { SidebarMove } from "../navigation/sidebar-order";

export type ThreadMenuAction = ThreadAction | "today" | "move" | "snooze" | "wake" | SidebarMove;

function reorderOptions(enabled: boolean): PickerSection<ThreadMenuAction> {
  return {
    title: enabled ? "Move" : undefined,
    options: enabled
      ? [
          { value: "up", label: "Move up", icon: "arrow-up" },
          { value: "down", label: "Move down", icon: "arrow-down" },
          { value: "top", label: "Move to top", icon: "arrow-up" },
          { value: "bottom", label: "Move to bottom", icon: "arrow-down" },
        ]
      : [],
  };
}

export interface ThreadActionProps {
  thread: ui.Thread;
  onSideThread?: () => void;
  onGoal?: () => void;
  goalOpen?: boolean;
  onReorder?: ((direction: SidebarMove) => void) | undefined;
  readOnly?: boolean;
}

function snoozeOptions(thread: ui.Thread, enabled: boolean): PickerSection<ThreadMenuAction>["options"] {
  if (!enabled) return [];

  const change: PickerSection<ThreadMenuAction>["options"][number] = {
    value: "snooze",
    label: thread.snoozed ? "Change snooze…" : "Snooze…",
    icon: "moon",
  };

  return thread.snoozed ? [change, { value: "wake", label: "Wake thread", icon: "sun" }] : [change];
}

const idle = () => () => {};

function useThreadPriority(id: string) {
  const { today } = useSession();
  const [open, setOpen] = useState(false);

  const added = useSyncExternalStore(today?.subscribe ?? idle, () =>
    today?.snapshot().plan.entries.some((item) => item.id === id),
  );

  function select() {
    if (!today) return;
    const { status } = today.snapshot();

    if (added || status !== "ready") {
      setOpen(true);

      return;
    }

    today.change({ action: "add", id });
    toast("Added to today", { label: "View plan", run: () => setOpen(true) });
  }

  return { added, open, select, close: () => setOpen(false) };
}

/** Shared by header and sidebar rows. The caller supplies only actions specific to the open screen. */
export function ThreadActionControls({
  thread,
  children,
  onSideThread,
  onGoal,
  goalOpen,
  onReorder,
  readOnly = false,
}: ThreadActionProps & {
  children: (sections: PickerSection<ThreadMenuAction>[], select: (action: ThreadMenuAction) => void) => ReactNode;
}) {
  const state = useThreadActions(thread);
  const { view } = useDevicePreferences();
  const priority = useThreadPriority(thread.id);
  const [rename, setRename] = useState(false);
  const [move, setMove] = useState(false);
  const [snooze, setSnooze] = useState<"open" | "closed">();
  const [title, setTitle] = useState("");
  const canSnooze = !state.archived && !thread.deletedAt && !thread.spawnedByAgent;
  const snoozeDisabled = readOnly || state.disabled || !canSnooze;
  const snoozing = useThreadSnooze(thread, snoozeDisabled);
  const disabled = state.disabled || state.busy || snoozing.busy;

  const sections = actionSections(
    { thread, onReorder, onSideThread, onGoal, goalOpen },
    state,
    canSnooze,
    priority.added,
    threadGroupingAction(thread, view.automaticSection),
  );

  function select(action: ThreadMenuAction) {
    if (action === "today") priority.select();
    else if (action === "rename") {
      setTitle(thread.title);
      setRename(true);
    } else if (action === "snooze") setSnooze("open");
    else if (action === "wake") {
      void snoozing.setSnooze(false).then((saved) => {
        if (!saved) toast("Could not wake the thread. Check the connection and retry.");
      });
    } else if (action === "move") setMove(true);
    else if (action === "side") onSideThread?.();
    else if (action === "goal") onGoal?.();
    else if (action === "up" || action === "down" || action === "top" || action === "bottom") onReorder?.(action);
    else state.run(action);
  }

  return (
    <>
      {children(
        sections.map((section) => ({
          ...section,
          options: section.options.map((option) => ({
            ...option,
            disabled: readOnly || disabled || option.disabled,
          })),
        })),
        select,
      )}
      {priority.open && <TodaySheet onClose={priority.close} />}
      <RenameThread state={state} visible={rename} title={title} setTitle={setTitle} onClose={() => setRename(false)} />
      {snooze && (
        <ThreadSnoozeSheet
          thread={thread}
          visible={snooze === "open"}
          disabled={snoozeDisabled}
          busy={snoozing.busy}
          onClose={() => setSnooze("closed")}
          onSnooze={(until) => snoozing.setSnooze(true, until)}
        />
      )}
      {move && !state.disabled && (
        <ItemComputerMove item={{ kind: "thread", id: thread.id }} onClose={() => setMove(false)} />
      )}
    </>
  );
}

function actionSections(
  { thread, onReorder, onSideThread, onGoal, goalOpen }: ThreadActionProps,
  { archived, pinned, canGenerateTitle }: ReturnType<typeof useThreadActions>,
  canSnooze: boolean,
  inPlan: boolean | undefined,
  grouping: ReturnType<typeof threadGroupingAction>,
): PickerSection<ThreadMenuAction>[] {
  return [
    reorderOptions(!!onReorder),
    {
      options: [
        ...(onSideThread
          ? [
              {
                value: "side" as const,
                label: "New side thread",
                icon: "arrows-right-left" as const,
                disabled: archived || Boolean(thread.worktree?.removedAt),
              },
            ]
          : []),
        ...(onGoal
          ? [
              {
                value: "goal" as const,
                label: goalOpen ? "Replace goal" : "Set goal",
                icon: "flag" as const,
                disabled: archived || Boolean(thread.worktree?.removedAt),
              },
            ]
          : []),
      ],
    },
    {
      options: [
        {
          value: "today",
          label: inPlan ? "Manage priority" : "Add to today",
          icon: "calendar-days",
          disabled: archived && !inPlan,
        },
        { value: "pin", label: pinned ? "Unpin thread" : "Pin thread", icon: "star" },
        ...(grouping ? [{ value: "grouping" as const, ...grouping }] : []),
        { value: "rename", label: "Rename thread", icon: "pencil-square", disabled: archived },
        ...(!thread.nodeId
          ? [{ value: "move" as const, label: "Move to a computer", icon: "arrows-right-left" as const }]
          : []),
        ...(canGenerateTitle
          ? [
              {
                value: "regenerate" as const,
                label: "Regenerate title",
                icon: "arrow-path" as const,
                disabled: archived || thread.titleGenerating || thread.lastSeq === 0n,
              },
            ]
          : []),
        {
          value: "read",
          label: thread.markedUnread || thread.unseenResult ? "Mark as read" : "Mark as unread",
          icon: "chat-bubble-left",
        },
        ...snoozeOptions(thread, canSnooze),
      ],
    },
    {
      options: [
        {
          value: "archive",
          label: archived
            ? thread.archivedBy === "cascade"
              ? "Unarchive with parent"
              : "Unarchive thread"
            : "Archive thread",
          icon: "archive-box",
        },
        { value: "delete", label: "Delete thread", icon: "trash", tone: "danger" },
      ],
    },
  ];
}

function RenameThread({
  state,
  visible,
  title,
  setTitle,
  onClose,
}: {
  state: ReturnType<typeof useThreadActions>;
  visible: boolean;
  title: string;
  setTitle: (value: string) => void;
  onClose: () => void;
}) {
  return (
    <Overlay label="Rename thread" visible={visible && !state.disabled} onClose={onClose}>
      <View style={{ padding: 16, gap: 12 }}>
        <Field label="Title" value={title} onChangeText={setTitle} maxLength={500} autoFocus />
        <Button
          title="Rename thread"
          variant="primary"
          disabled={!title.trim()}
          busy={state.busy}
          onPress={() =>
            void state.rename(title.trim()).then((saved) => {
              if (saved) onClose();
            })
          }
        />
      </View>
    </Overlay>
  );
}
