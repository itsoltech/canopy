import type { ui } from "@canopy/contracts";
import type { FeedInput } from "./feed.ts";

/**
 * Older workers could attach a dispatched prompt to an already published goal turn.
 * The steer targeted the goal, but its echo and the work landed on the queued prompt.
 * Only join them for display. Stop, steer and queue operations need the original IDs.
 */
export function linkedGoalWork({ turns, entries, notices, steers }: FeedInput) {
  const goal = turns.find((turn) => turn.status === "running" && turn.trigger === "provider" && turn.goalId);

  if (!goal || goal.withdrawn || goal.rewindId || !goal.startedAt) return;

  const dispatched = turns.filter(
    (turn) => turn.status === "queued" && turn.dispatched && !turn.withdrawn && !turn.rewindId,
  );

  const prompt = dispatched[0];

  if (!prompt || dispatched.length !== 1 || prompt.ordinal >= goal.ordinal) return;

  if (notices.some((notice) => notice.turnId === goal.id)) return;
  const delivered = new Set(steers.flatMap((s) => (s.turnId === goal.id && s.status === "delivered" ? [s.id] : [])));

  if (!delivered.size) return;
  let linked = false;

  for (const { turnId, item } of entries) {
    if (turnId === goal.id) return;

    if (turnId !== prompt.id || item.parentItemId || item.content.case !== "userMessage") continue;

    if (delivered.has(item.content.value.clientId)) linked = true;
  }

  if (!linked) return;
  const work: ui.Turn = { ...prompt, status: goal.status, goalId: goal.goalId, startedAt: goal.startedAt };

  return { goal, work, turns: turns.flatMap((turn) => (turn === goal ? [] : [turn === prompt ? work : turn])) };
}
