import type { ui } from "@canopy/contracts";
import { needsYou, unseenResult, type TurnResult } from "./thread-activity.ts";

export type ThreadEvent = "completed" | "failed" | "stopped" | "approval" | "answer";

const results = { completed: "completed", failed: "failed", interrupted: "stopped" } satisfies Record<
  TurnResult,
  ThreadEvent
>;

const busy = (thread: ui.Thread) => thread.status === "running" || thread.status === "creating";

function interactionCount(thread: ui.Thread) {
  if (!needsYou(thread)) return 0;

  return thread.noticeInteractionCount ?? Math.max(thread.pendingInteractions, 1);
}

export function newInteractionNotice(before: ui.Thread | undefined, next: ui.Thread) {
  const count = interactionCount(next);
  const previous = before ? interactionCount(before) : 0;

  return (
    count > previous || (count > 0 && count === previous && next.noticeInteractionId !== before?.noticeInteractionId)
  );
}

export function hasThreadNotice(thread: ui.Thread) {
  return (
    interactionCount(thread) > 0 ||
    Boolean(thread.noticeResultSeq !== 0n && !thread.interruptedByUser && unseenResult(thread))
  );
}

/** Snapshots establish a baseline. Each live alert belongs to the request or result that changed. */
export function notificationEvent(before: ui.Thread | undefined, next: ui.Thread): ThreadEvent | undefined {
  if (!before || next.spawnedByAgent || next.deletedAt || next.status === "archived") return;

  if (newInteractionNotice(before, next)) return next.noticeInteractionKind === "permission" ? "approval" : "answer";

  if (busy(next) || next.interruptedByUser || next.noticeResultSeq === 0n) return;
  const result = unseenResult(next);

  const changed =
    next.noticeResultSeq === undefined
      ? result !== before.unseenResult || busy(before)
      : next.noticeResultSeq !== before.noticeResultSeq;

  return result && changed ? results[result] : undefined;
}
