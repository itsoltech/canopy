import type { ui } from "@canopy/contracts";
import { awayReason } from "#lib/features/computers/computers.ts";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { todayPlan } from "./plan.svelte.ts";

export const planStorageError = "Canopy can’t save this plan. Check your browser storage and try again.";

export function priorityAvailable(overview: OverviewState, thread: ui.Thread | undefined): boolean {
  return Boolean(
    thread &&
    !thread.deletedAt &&
    thread.status !== "archived" &&
    (!thread.nodeId || !awayReason(overview.computer(thread.nodeId))),
  );
}

export function remaining(overview: OverviewState): number {
  return todayPlan.today.filter(({ id, done }) => !done && priorityAvailable(overview, overview.threads.get(id)))
    .length;
}

export function priorityCount(overview: OverviewState): string {
  const count = remaining(overview);

  return count > todayPlan.limit ? `${count - todayPlan.limit} over target` : `${count} open`;
}

export function addPriority(overview: OverviewState, id: string): void {
  if (!priorityAvailable(overview, overview.threads.get(id))) return;
  todayPlan.add(id);

  if (todayPlan.unsaved) {
    toast(planStorageError, { tone: "error" });

    return;
  }

  const count = remaining(overview);

  if (count > todayPlan.limit) {
    toast("Added to today", {
      tone: "info",
      description: `You have ${count} open priorities. Move one to tomorrow or keep them all.`,
    });
  } else toast("Added to today");
}
