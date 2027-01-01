import type { ServerNotification } from "@canopy/codex-protocol";
import type { CodexThreadContext, Entry } from "./thread-types.ts";

/** Background commands legitimately emit after completion. Late model output or lifecycle events do not. */
export function warnLateEvent(ctx: CodexThreadContext, entry: Entry, notification: ServerNotification): void {
  const turnId = (() => {
    switch (notification.method) {
      case "turn/started":
      case "turn/completed":
        return notification.params.turn.id;
      case "item/started":
      case "item/completed":
        return notification.params.item.type === "commandExecution" ? undefined : notification.params.turnId;
      case "item/agentMessage/delta":
      case "item/reasoning/textDelta":
      case "item/reasoning/summaryTextDelta":
        return notification.params.turnId;
      default:
        return undefined;
    }
  })();

  const finished = turnId && entry.finishedTurns.get(turnId);

  if (!finished || finished.warnedLate) return;
  finished.warnedLate = true;
  ctx.options.log?.(
    JSON.stringify({
      event: "codex_late_turn_event",
      threadId: entry.platformId,
      turnId: finished.platformId,
      providerTurnId: turnId,
      method: notification.method,
    }),
  );
}
