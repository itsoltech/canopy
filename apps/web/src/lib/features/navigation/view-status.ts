import { botList } from "#lib/features/bots/bot-list.svelte.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { needsYou } from "#lib/features/threads/activity.ts";
import { sidebarWorkingCount } from "@canopy/client-state/sidebar-threads";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import { isThreadSnoozed } from "@canopy/domain/thread-snooze";
import type { ViewId } from "./views.ts";

export type ViewStatusTone = "working" | "unread" | "attention";

/** A marker on a rail item and the words that say the same to assistive technology. */
export interface ViewStatus {
  readonly tone: ViewStatusTone;
  readonly description: string;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function threadsStatus(overview: OverviewState): ViewStatus | undefined {
  const threads = [...overview.threads.values()];
  const lookup = (id: string) => overview.threads.get(id);

  const attention = threads.filter((thread) => needsYou(thread) && !isThreadSnoozed(thread, lookup)).length;

  if (attention) return { tone: "attention", description: `${plural(attention, "thread needs", "threads need")} you` };

  // Turns running right now, one per thread tree; snoozed trees stay quiet here as in the list.
  const working = sidebarWorkingCount(threads, lookup, devicePreferences.view.includeAutoresearch);

  return working ? { tone: "working", description: `${plural(working, "thread", "threads")} working` } : undefined;
}

function botsStatus(overview: OverviewState): ViewStatus | undefined {
  const live = botList.list.filter((bot) => !bot.archived);
  const unread = live.reduce((sum, bot) => sum + bot.unreadCount, 0);

  if (unread) return { tone: "unread", description: `${plural(unread, "unread message", "unread messages")}` };

  if (live.some((bot) => bot.pendingApproval && !overview.threadSnoozed(bot.pendingApproval.threadId)))
    return { tone: "attention", description: "a bot needs you" };
  const working = live.filter((bot) => botList.executing(bot.id)).length;

  return working ? { tone: "working", description: `${plural(working, "bot", "bots")} working` } : undefined;
}

/**
 * What waits in each view with a module, one marker per view. Threads: threads that need the user, then work in
 * progress. Bots: unread messages, then a pending approval, then work in progress.
 */
export function viewStatus(overview: OverviewState, view: ViewId, enabled: boolean): ViewStatus | undefined {
  if (!enabled) return undefined;

  if (view === "threads") return threadsStatus(overview);

  return view === "bots" ? botsStatus(overview) : undefined;
}
