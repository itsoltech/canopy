import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { Match, Schema } from "effect";
import type { JsonObject } from "@canopy/domain";
import type { ThreadEventInit } from "../../journal/index.ts";

type Block = JsonObject;

/** Evaluator verdict of a /goal Stop hook (goal_status attachment in the session transcript). */
export interface GoalVerdict {
  readonly met: boolean;
  readonly failed?: boolean;
  readonly sentinel?: boolean;
  readonly condition: string;
  readonly reason?: string;
  readonly iterations?: number;
}

const ActiveGoal = Schema.Struct({
  type: Schema.String,
  value: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        condition: Schema.optionalKey(Schema.String),
        iterations: Schema.optionalKey(Schema.Number),
        last_reason: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});

/** A notification consumed without a model turn (notably an old task's stop notice on resume). */
type TurnMessage = {
  type: string;
  subtype?: string;
  is_error?: boolean;
  num_turns?: number;
  origin?: { kind: string };
};

export function isTaskNotificationAck(message: TurnMessage): boolean {
  return (
    message.type === "result" &&
    message.subtype === "success" &&
    !message.is_error &&
    message.num_turns === 0 &&
    message.origin?.kind === "task-notification"
  );
}

/** Messages starting a provider turn. init must reserve the turn before a slow model's first output arrives. */
export function startsTurn(message: TurnMessage): boolean {
  return (
    !isTaskNotificationAck(message) &&
    ((message.type === "system" && message.subtype === "init") ||
      message.type === "assistant" ||
      message.type === "stream_event" ||
      message.type === "result")
  );
}

/** The local answer of /goal (a synthetic assistant message): goal set or cleared. */
export function goalAnswer(blocks: readonly Block[]): NonNullable<ThreadEventInit["body"]> | undefined {
  const text = blocks.map((b) => (b["type"] === "text" ? String(b["text"]) : "")).join("");
  const set = /^Goal set: ([\s\S]+)$/.exec(text)?.[1];

  if (set) return { case: "goalState", value: { nativeStatus: "active", objective: set, condition: set } };
  const cleared = /^Goal cleared: ([\s\S]+)$/.exec(text)?.[1];

  if (cleared)
    return {
      case: "goalState",
      value: { nativeStatus: "cleared", cleared: true, objective: cleared, condition: cleared },
    };

  return undefined;
}

/** Only a concrete active_goal carries a verdict. A null value leaves the recorded transcript authoritative. */
export function activeGoalState(message: SDKMessage): ThreadEventInit["body"] {
  const active = Schema.decodeUnknownSync(ActiveGoal)(message);

  if (active.type !== "active_goal" || !active.value) return undefined;

  return {
    case: "goalState",
    value: {
      nativeStatus: "active",
      objective: active.value.condition ?? "",
      condition: active.value.condition ?? "",
      iterations: active.value.iterations ?? 0,
      lastReason: active.value.last_reason ?? "",
    },
  };
}

/** Accumulates evaluator iterations for the current native goal in this session. */
export class ClaudeGoalVerdicts {
  #goalChecks = 0;

  event(
    verdict: GoalVerdict,
    turnId: string | undefined,
    origin?: { providerThreadId: string; providerBindingId: string },
  ): ThreadEventInit[] {
    if (verdict.sentinel) {
      this.#goalChecks = 0;

      return [];
    }

    const nativeStatus = Match.value(verdict).pipe(
      Match.when({ met: true }, () => "met"),
      Match.when({ failed: true }, () => "failed"),
      Match.orElse(() => "active"),
    );

    if (nativeStatus === "active") this.#goalChecks++;
    const iterations = verdict.iterations ?? this.#goalChecks + (nativeStatus === "active" ? 0 : 1);

    return [
      {
        ...(turnId && { turnId: turnId }),
        rawJson: JSON.stringify({ type: "goal_status", ...verdict }),
        body: {
          case: "goalState",
          value: {
            ...origin,
            nativeStatus,
            objective: verdict.condition,
            condition: verdict.condition,
            iterations,
            lastReason: verdict.reason ?? "",
          },
        },
      },
    ];
  }
}
