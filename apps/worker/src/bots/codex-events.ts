import { Deferred, Effect, Stream } from "effect";
import type { ServerNotification } from "@canopy/codex-protocol";
import { ItemDeltaField, ItemStatus } from "@canopy/contracts";
import type { CodexAppServer } from "../providers/codex/app-server.ts";
import { codexErrorCode } from "../providers/codex/status-mapping.ts";
import { codexUsage } from "../providers/usage-limits.ts";
import { decodeJson } from "../providers/json.ts";
import { BotHarnessFailure, type BotHarnessContext } from "./types.ts";
import { rejectBotToolApproval } from "./failures.ts";
import type { CodexConsumedUsage } from "../providers/codex/consumed-usage.ts";

function codexFailure(error: import("@canopy/codex-protocol").v2.TurnError | null | undefined) {
  return new BotHarnessFailure(
    codexErrorCode(decodeJson(error?.codexErrorInfo ?? null)) || "HARNESS_ERROR",
    error?.message,
  );
}

// A call owns several Codex turns. Give their usage one cumulative counter per model
// while keeping the native ids for filtering stale or unrelated notifications.
function usageNotification(event: ServerNotification, turnId?: string): ServerNotification | undefined {
  switch (event.method) {
    case "rawResponse/completed":
      return turnId ? { method: event.method, params: { ...event.params, turnId } } : event;
    case "thread/tokenUsage/updated":
      return turnId ? { method: event.method, params: { ...event.params, turnId } } : event;
    case "model/rerouted":
      return turnId ? { method: event.method, params: { ...event.params, turnId } } : event;
    default:
      return undefined;
  }
}

export function codexBotEvents(
  ctx: BotHarnessContext,
  server: CodexAppServer["Service"],
  done: Deferred.Deferred<void, Error>,
  native: { id: string; turn: string; completed: boolean },
  consumed: CodexConsumedUsage,
) {
  return server.notifications.pipe(
    Stream.runForEach((event) =>
      Effect.gen(function* () {
        if (event.method === "account/rateLimits/updated")
          return Effect.sync(() => ctx.onUsage?.(codexUsage(event.params.rateLimits)));

        if (!("threadId" in event.params) || event.params.threadId !== native.id) return Effect.void;

        if (ctx.voice && event.method === "thread/realtime/closed") {
          // A local hangup can win the signaling race before Codex reports a
          // failed transcript flush. Never advance the shared cursor in that case.
          const { reason } = event.params;

          return reason === "error" || reason === "history_recovery_required"
            ? Deferred.fail(done, new BotHarnessFailure("HARNESS_ERROR"))
            : Deferred.succeed(done, undefined);
        }

        if (event.method === "turn/started") {
          if (!native.turn || ctx.voice) native.turn = event.params.turn.id;

          if (event.params.turn.id === native.turn) consumed.beginTurn(ctx.voice ? ctx.input.turnId : native.turn);

          return Effect.void;
        }

        const owned = "turnId" in event.params && event.params.turnId === native.turn;

        const usageEvent = usageNotification(event, owned && ctx.voice ? ctx.input.turnId : undefined);

        if (usageEvent) {
          yield* Effect.promise(() => consumed.prepare(usageEvent, owned));
          const snapshots = consumed.observe(usageEvent, owned);

          return Effect.promise(async () => {
            for (const usage of snapshots) await ctx.record({ body: { case: "usageUpdated", value: { usage } } });
          });
        }

        if (
          (event.method === "item/started" || event.method === "item/completed") &&
          event.params.turnId === native.turn &&
          event.params.item.type === "userMessage" &&
          event.params.item.clientId
        ) {
          const clientId = event.params.item.clientId;

          return Effect.promise(() => ctx.steering?.applied(clientId) ?? Promise.resolve());
        }

        if (
          event.method === "item/completed" &&
          event.params.item.type === "mcpToolCall" &&
          event.params.item.server === "canopy" &&
          /MCP tool call requires approval|approval required.*approval policy.*never/i.test(
            event.params.item.error?.message ?? "",
          )
        )
          return Effect.tryPromise({
            try: () => rejectBotToolApproval(ctx),
            catch: () => new BotHarnessFailure("tool_approval"),
          }).pipe(Effect.catch((error) => Deferred.fail(done, error)));

        // Delegations are private input to the voice model. Only its spoken replies enter the chat.
        if (ctx.voice) {
          if (
            event.method === "turn/completed" &&
            event.params.turn.id === native.turn &&
            event.params.turn.status === "failed"
          )
            return Deferred.fail(done, codexFailure(event.params.turn.error));

          return Effect.void;
        }

        if (owned && event.method === "item/agentMessage/delta")
          return Effect.promise(() =>
            ctx.record({
              body: {
                case: "itemDelta",
                value: { itemId: event.params.itemId, field: ItemDeltaField.TEXT, chunk: event.params.delta },
              },
            }),
          );

        if (
          owned &&
          (event.method === "item/started" || event.method === "item/completed") &&
          event.params.item.type === "agentMessage"
        ) {
          const item = event.params.item;
          const started = event.method === "item/started";

          return Effect.promise(() =>
            ctx.record({
              body: {
                case: started ? "itemStarted" : "itemCompleted",
                value: {
                  item: {
                    itemId: item.id,
                    status: started ? ItemStatus.IN_PROGRESS : ItemStatus.COMPLETED,
                    content: { case: "agentMessage", value: { text: item.text, phase: item.phase ?? "" } },
                  },
                },
              },
            }),
          );
        }

        if (event.method === "turn/completed") {
          if (event.params.turn.id !== native.turn) return Effect.void;
          native.completed = true;

          return event.params.turn.status === "completed"
            ? Deferred.succeed(done, undefined)
            : Deferred.fail(done, codexFailure(event.params.turn.error));
        }

        return Effect.void;
      }).pipe(Effect.flatten),
    ),
  );
}
