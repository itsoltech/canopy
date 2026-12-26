import type { ui } from "@canopy/contracts";
import { isUuid } from "./humanize.ts";
import { noticePreview } from "./notice-preview.ts";
import { needsYou, unseenResult, type TurnResult } from "./thread-activity.ts";

export type ThreadEvent = "completed" | "failed" | "stopped" | "approval" | "answer";

const results = { completed: "completed", failed: "failed", interrupted: "stopped" } satisfies Record<
  TurnResult,
  ThreadEvent
>;

const busy = (thread: ui.Thread) => thread.status === "running" || thread.status === "creating";

/** Planning is an ordinary conversation. Only execution threads share the run's result. */
export const isResearchExecution = (thread: ui.Thread) =>
  !!thread.autoresearchId && thread.autoresearchRole !== "planner";

export function threadNotificationTitle(thread: ui.Thread) {
  // An execution thread's generated title contains part of the research question.
  return (isResearchExecution(thread) ? noticePreview(thread.title) : thread.title) || "Untitled thread";
}

export function researchNotice(status: string, question: string) {
  if (status !== "completed" && status !== "failed" && status !== "stopped") return;

  return { title: `Research ${status}`, body: noticePreview(question) || "Autoresearch" };
}

/** Only live finish events enter here. Keep recent ids across overview reconnects. */
export function researchNotifications() {
  const recent: string[] = [];

  return ({ runId, status, question }: ui.AutoresearchFinished) => {
    if (!isUuid(runId) || runId.includes("~") || recent.includes(runId)) return;
    const notice = researchNotice(status, question);

    if (!notice) return;
    recent.push(runId);

    if (recent.length > 128) recent.shift();

    return notice;
  };
}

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

function resultNotice(thread: ui.Thread) {
  if (isResearchExecution(thread) || thread.interruptedByUser || thread.noticeResultSeq === 0n) return;

  return unseenResult(thread);
}

export function hasThreadNotice(thread: ui.Thread) {
  return interactionCount(thread) > 0 || Boolean(resultNotice(thread));
}

/** Snapshots establish a baseline. Each live alert belongs to the request or result that changed. */
export function notificationEvent(before: ui.Thread | undefined, next: ui.Thread): ThreadEvent | undefined {
  if (!before || next.spawnedByAgent || next.deletedAt || next.status === "archived") return;

  if (newInteractionNotice(before, next)) return next.noticeInteractionKind === "permission" ? "approval" : "answer";

  if (busy(next)) return;
  const result = resultNotice(next);

  // Deleting a run can detach a conversation kept by the owner. Its old result just became visible.
  if (isResearchExecution(before) && next.noticeResultSeq && next.noticeResultSeq <= before.lastSeq) return;

  const changed =
    next.noticeResultSeq === undefined
      ? result !== before.unseenResult || busy(before)
      : next.noticeResultSeq !== before.noticeResultSeq;

  return result && changed ? results[result] : undefined;
}
