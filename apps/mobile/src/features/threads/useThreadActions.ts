import type { Client } from "@connectrpc/connect";
import { threadGroupingResult } from "@canopy/client-state/sidebar-threads";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import { useRef, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { router } from "expo-router";
import { ui } from "@canopy/contracts";
import { getCurrentRoute } from "../../state/current-route";
import { useSession } from "../../state/session";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { confirm } from "../../ui/Confirm";
import { toast } from "../../ui/Toast";
import { useComputerHome } from "../computers/presence";

export type ThreadAction =
  | "side"
  | "goal"
  | "pin"
  | "grouping"
  | "rename"
  | "regenerate"
  | "read"
  | "archive"
  | "delete";

type CommitOptions = { requireConfirmation?: boolean };

async function changeGrouping(
  thread: ui.Thread,
  api: Pick<Client<typeof ui.GatewayService>, "updateThread">,
  settle: (thread: ui.Thread) => void,
) {
  async function save(detachedFromSource: boolean) {
    const { thread: saved } = await api.updateThread({ threadId: thread.id, detachedFromSource });

    if (saved?.detachedFromSource !== detachedFromSource) throw new Error("Thread grouping unchanged");
    settle(saved);

    return saved;
  }

  const saved = await save(!thread.detachedFromSource);
  toast(threadGroupingResult(saved), {
    label: "Undo",
    run: async () => {
      await save(!saved.detachedFromSource);
    },
  });
}

export function useThreadActions(thread: ui.Thread) {
  const { client, online, drafts, today } = useSession();
  const appearance = useAppearance();
  const { settleThread } = useOverview();
  const home = useComputerHome(thread.nodeId);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const pinned = appearance.user?.sidebar?.pinnedThreadIds.includes(thread.id) ?? false;
  const archived = Boolean(thread.archivedAt) || thread.status === "archived";
  const generation = appearance.user?.textGeneration;
  const canGenerateTitle = supportsIsolatedRuns(generation?.model ? generation.provider : thread.provider);
  const disabled = !client || !online || home.away || Boolean(thread.deletedAt) || !appearance.user;

  async function execute(action: Exclude<ThreadAction, "side" | "goal">, title?: string) {
    if (!client || disabled || running.current) return false;
    running.current = true;
    setBusy(true);

    try {
      if (action === "rename") await client.api.updateThread({ threadId: thread.id, title });
      else if (action === "grouping") await changeGrouping(thread, client.api, settleThread);
      else if (action === "pin") {
        const user = (await client.api.getSettings({})).user;

        if (!user) throw new Error("Settings unavailable");
        const sidebar = create(ui.SidebarSettingsSchema, user.sidebar);
        sidebar.pinnedThreadIds = pinned
          ? sidebar.pinnedThreadIds.filter((value) => value !== thread.id)
          : [...new Set([...sidebar.pinnedThreadIds, thread.id])];
        await client.api.updateUserSettings({ expectedVersion: user.version, sidebar });
        await appearance.reload();
      } else if (action === "regenerate") await client.api.regenerateTitle({ threadId: thread.id });
      else if (action === "read")
        await client.api.setThreadRead({ threadId: thread.id, unread: !(thread.markedUnread || thread.unseenResult) });
      else if (action === "archive") {
        const threadId = archived && thread.archivedBy === "cascade" ? thread.parentThreadId : thread.id;

        // The response settles the row if the stream does not echo it (stream down, update lost).
        const { thread: saved } = await client.api.setThreadArchived({ threadId, archived: !archived });

        if (saved) settleThread(saved);

        if (!archived)
          toast("Thread archived", {
            label: "Undo",
            run: async () => {
              const { thread: restored } = await client.api.setThreadArchived({ threadId, archived: false });

              if (restored) settleThread(restored);
            },
          });
      } else if (action === "delete") {
        const result = await client.api.deleteThread({ threadId: thread.id });

        for (const deletedId of result.threadIds) {
          drafts?.removeThread(deletedId);
          today?.remove(deletedId);
        }

        const { pathname: path, id } = getCurrentRoute();

        if (path.startsWith("/thread/") && id && result.threadIds.includes(id)) router.replace("/");
        toast("Thread deleted");
      }

      return true;
    } catch {
      toast("Could not update the thread. Check the connection and retry.");

      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  /**
   * Runs the action, or asks first when the settings want a confirmation. Resolves with the outcome when it runs at
   * once; `undefined` when a dialog took over (the caller cannot tell whether it will run).
   */
  function commit(
    action: Exclude<ThreadAction, "side" | "goal" | "rename">,
    options: CommitOptions = {},
  ): Promise<boolean> | undefined {
    const general = appearance.user?.general;

    if (action === "delete" && general?.confirmDelete !== false) {
      confirm({
        title: "Delete thread?",
        description: `This permanently deletes “${thread.title || "Untitled thread"}” and its side threads. Running turns stop. Canopy cancels scheduled work. You keep your workspace files.`,
        confirm: "Delete thread",
        action: () => void execute(action),
      });
    } else if (action === "archive" && !archived && (options.requireConfirmation || general?.confirmArchive)) {
      confirm({
        title: "Archive thread?",
        description:
          "Canopy also archives its side threads and the threads it started on the same gateway. Detached threads stay open. Running turns stop. Canopy cancels scheduled work.",
        confirm: "Archive thread",
        danger: false,
        action: () => void execute(action),
      });
    } else if (action === "pin" && pinned && general?.confirmUnpin) {
      confirm({
        title: "Unpin thread?",
        description: "This removes the thread from pinned threads.",
        confirm: "Unpin thread",
        danger: false,
        action: () => void execute(action),
      });
    } else return execute(action);

    return undefined;
  }

  function run(action: Exclude<ThreadAction, "side" | "goal" | "rename">) {
    void commit(action);
  }

  return {
    busy,
    disabled,
    pinned,
    archived,
    canGenerateTitle,
    run,
    commit,
    rename: (title: string) => execute("rename", title),
  };
}

export function useThreadSnooze(thread: ui.Thread, disabled: boolean) {
  const { client } = useSession();
  const { updateThreadSnooze } = useOverview();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);

  async function setSnooze(snoozed: boolean, until?: Date) {
    if (!client || disabled || running.current) return false;
    running.current = true;
    setBusy(true);

    try {
      const { thread: saved } = await client.api.setThreadSnooze({
        threadId: thread.id,
        snoozed,
        snoozedUntil: until ? timestampFromDate(until) : undefined,
      });

      if (!saved) return false;
      updateThreadSnooze(thread, saved);

      return true;
    } catch {
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { busy, setSnooze };
}
