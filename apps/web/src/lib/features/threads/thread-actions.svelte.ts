import { projectHref } from "#lib/features/projects/project-list.ts";
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { goto } from "$app/navigation";
import { getContext, setContext, tick } from "svelte";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { revealThreadDirectory, updateThread } from "./api.ts";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import { threadGroupingResult } from "@canopy/client-state/sidebar-threads";
import { requestTitleRegeneration } from "./title-actions.ts";
import type { ThreadActionId } from "./thread-actions.ts";
import { ThreadBulkActions } from "./thread-bulk-actions.svelte.ts";

const KEY = Symbol("thread-actions");
export const provideThreadActions = (actions: ThreadActions) => setContext(KEY, actions);
export const useThreadActions = () => getContext<ThreadActions>(KEY);

export function focusOrigin(): HTMLElement | undefined {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  // A submenu closes with its parent. Restore focus to the trigger outside both.
  const menu = focused?.closest('[role="menu"]:not([role="menu"] *)');

  return menu?.id
    ? (document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`) ?? focused)
    : focused;
}

export function restoreSnoozeFocus(source?: HTMLElement): void {
  if (source?.isConnected && !source.closest("[inert]")) source.focus({ preventScroll: true });
  else if (document.activeElement === document.body)
    document.querySelector<HTMLElement>("[data-snoozed-section] h2 button")?.focus({ preventScroll: true });
}

export class ThreadActions {
  dialog = $state.raw<{
    kind: "rename" | "delete" | "unpin" | "archive";
    thread: ui.Thread;
    afterArchive?: () => void;
  }>();
  /** The thread "Move to…" is open for (MoveDialog). */
  moving = $state.raw<ui.Thread>();
  /** The thread "Move to another worker…" is open for (ThreadTransferDialog). */
  transferring = $state.raw<ui.Thread>();
  /** `group`: the sidebar's selected threads, snoozed together until a chosen time (`done` runs after). */
  snoozing = $state.raw<{
    thread: ui.Thread;
    custom: boolean;
    group?: { threads: ui.Thread[]; done?: () => void };
  }>();
  saving = $state(false);
  returnFocus: HTMLElement | undefined;
  /** The same actions for several threads at once (the sidebar's selection). */
  readonly bulk = new ThreadBulkActions(this);
  constructor(
    readonly overview: OverviewState,
    readonly settings: SettingsState,
    readonly currentId: () => string | undefined,
  ) {}

  async copy(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      toast("Copied");
    } catch {
      toast("Could not copy to the clipboard", { tone: "error" });
    }
  }

  link(thread: ui.Thread): string {
    return new URL(`/threads/${thread.id}`, location.origin).href;
  }

  async run(action: ThreadActionId, thread: ui.Thread, confirmed = false, afterArchive?: () => void): Promise<void> {
    try {
      const unpin = action === "pin" && this.settings.sidebar.pinnedThreadIds.includes(thread.id);

      const ask =
        !confirmed &&
        ((unpin && this.settings.general.confirmUnpin) ||
          (action === "archive" && thread.status !== "archived" && this.settings.general.confirmArchive));

      if (ask) {
        this.openDialog(unpin ? "unpin" : "archive", thread);

        if (this.dialog && afterArchive) this.dialog = { ...this.dialog, afterArchive };

        return;
      }

      switch (action) {
        case "open":
          if (!window.canopyDesktop) window.open(this.link(thread), "_blank", "noopener,noreferrer");
          break;
        case "new":
          await goto(`/threads/new?project=${encodeURIComponent(thread.projectId)}`);
          break;
        case "pin":
          await this.settings.pinThread(thread.id, !this.settings.sidebar.pinnedThreadIds.includes(thread.id));
          break;
        case "grouping":
          await this.changeGrouping(thread);
          break;
        case "rename":
        case "delete": {
          this.openDialog(action, thread);

          if (action === "delete" && this.settings.general.confirmDelete === false) await this.confirm();
          break;
        }

        case "move":
          this.moving = thread;
          break;
        case "transfer":
          this.transferring = thread;
          break;
        case "regenerate":
          await requestTitleRegeneration(thread.id);
          break;
        case "read":
          await this.lifecycle(thread.id, thread.markedUnread || thread.unseenResult ? "read" : "unread");
          break;
        case "snooze":
          this.openSnooze(thread);
          break;
        case "wake":
          await this.setSnooze(thread.id, false);
          break;
        case "reveal":
          await revealThreadDirectory(thread.id);
          break;
        case "filter":
          if (thread.status === "archived") devicePreferences.setView({ archivedThreadsExpanded: true });
          this.settings.updateSidebar({
            projectIds: [thread.projectId],
          });
          break;
        case "settings":
          await goto(
            this.overview.project(thread.projectId)?.kind === "scratch"
              ? "/settings/threads"
              : projectHref(thread.projectId),
          );
          break;
        case "archive":
          await this.archive(thread);
          afterArchive?.();
          break;
      }
    } catch (cause) {
      this.error(cause);
    }
  }

  private async changeGrouping(thread: ui.Thread) {
    const detachedFromSource = !thread.detachedFromSource;
    const before = this.overview.threads;
    const saved = await updateThread(thread.id, { detachedFromSource });

    if (saved?.detachedFromSource !== detachedFromSource)
      throw new Error("Could not change the thread group. Refresh the list and try again.");

    this.overview.remember([saved], before);
    toast(threadGroupingResult(saved), {
      action: { label: "Undo", run: () => void this.run("grouping", saved) },
    });
  }

  openSnooze(thread: ui.Thread, custom = false): void {
    this.returnFocus = focusOrigin();
    this.snoozing = { thread, custom };
  }

  async snoozeUntil(thread: ui.Thread, until?: Date): Promise<void> {
    const source = focusOrigin();

    try {
      await this.setSnooze(thread.id, true, until);
    } catch {
      toast("Could not snooze the thread. Try again.", { tone: "error" });
    }

    await tick();

    if (document.activeElement === document.body) restoreSnoozeFocus(source);
  }

  async setSnooze(id: string, snoozed: boolean, until?: Date): Promise<void> {
    const before = this.overview.threads;

    const response = await requestJson("POST", `/api/threads/${encodeURIComponent(id)}/snooze`, {
      snoozed,
      snoozedUntil: until?.toISOString(),
    });

    const { thread } = decode(ui.GetThreadResponseSchema, response);

    if (thread) this.overview.remember([thread], before);
  }

  async confirm(title?: string): Promise<void> {
    const dialog = this.dialog;

    if (!dialog || this.saving) return;
    this.saving = true;

    try {
      if (dialog.kind === "rename") {
        const thread = await updateThread(dialog.thread.id, { title: title?.trim() ?? "" });

        if (thread) this.publish(thread);
      } else if (dialog.kind === "unpin") {
        await this.settings.pinThread(dialog.thread.id, false);
      } else if (dialog.kind === "archive") {
        await this.archive(dialog.thread);
      } else {
        const ids = await this.delete(dialog.thread.id);
        const currentId = this.currentId();

        if (currentId && ids.includes(currentId)) await goto("/threads/new");
        toast("Thread deleted");
      }

      this.dialog = undefined;

      if (dialog.kind === "archive") dialog.afterArchive?.();
    } catch (cause) {
      this.error(cause);
    } finally {
      this.saving = false;
    }
  }

  private post(id: string, action: string) {
    return requestJson("POST", `/api/threads/${encodeURIComponent(id)}/lifecycle`, { action });
  }
  private async archive(thread: ui.Thread) {
    const archived = thread.status === "archived";
    const id = archived && thread.archivedBy === "cascade" ? thread.parentThreadId : thread.id;

    await this.lifecycle(id, archived ? "unarchive" : "archive");

    if (!archived)
      toast("Thread archived", {
        action: {
          label: "Undo",
          run: () => {
            void this.lifecycle(id, "unarchive").catch((cause) => this.error(cause));
          },
        },
      });
  }
  private openDialog(kind: "rename" | "delete" | "unpin" | "archive", thread: ui.Thread): void {
    this.returnFocus = focusOrigin();
    this.dialog = { kind, thread };
  }
  publish(thread: ui.Thread) {
    this.overview.apply(create(ui.OverviewUpdateSchema, { change: { case: "thread", value: thread } }));
  }
  async lifecycle(id: string, action: string) {
    const result = decode(ui.GetThreadResponseSchema, await this.post(id, action));

    if (result.thread) this.publish(result.thread);
  }
  async delete(id: string): Promise<string[]> {
    const { threadIds } = decode(ui.DeleteThreadResponseSchema, await this.post(id, "delete"));
    const deletedAt = timestampNow();

    for (const deletedId of threadIds) {
      const thread = this.overview.threads.get(deletedId);

      if (thread) this.publish({ ...thread, deletedAt });
    }

    return threadIds;
  }
  error(cause: unknown) {
    toast(cause instanceof Error ? cause.message : "Could not change the thread", { tone: "error" });
  }
}
