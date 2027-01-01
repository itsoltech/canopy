import type { ServerNotification, v2 } from "@canopy/codex-protocol";
import { ItemStatus, TurnEndSource, TurnOutcome, type Item } from "@canopy/contracts";
import { Effect } from "effect";
import { Journal, type ThreadEventInit } from "../../journal/index.ts";
import { reconcileTurn } from "../reconcile.ts";

import type { Entry, CodexThreadContext } from "./thread-types.ts";
import { withUserMentions } from "./thread-registry.ts";
import { warnLateEvent } from "./late-events.ts";

function nativeTurnFence({ options, codex }: CodexThreadContext) {
  return (entry: Entry, notification: ServerNotification) =>
    Effect.gen(function* () {
      const { method, params } = notification;

      const turnId =
        method === "turn/started" || method === "turn/completed"
          ? params.turn.id
          : params && "turnId" in params
            ? params.turnId
            : undefined;

      if (!turnId) return false;
      const alreadySuppressed = entry.suppressedNativeTurns;

      if (alreadySuppressed?.has(turnId)) {
        if (method === "turn/completed") alreadySuppressed.delete(turnId);

        return true;
      }

      if (method !== "turn/started" || entry.platformTurn(turnId) || options.allowProviderTurn?.() !== false)
        return false;

      const interrupted = yield* codex.request("turn/interrupt", { threadId: entry.codexId, turnId }).pipe(
        Effect.timeout("2 seconds"),
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );

      if (interrupted) {
        (entry.suppressedNativeTurns ??= new Set()).add(turnId);
        entry.turnStartPublication.unavailable(turnId);
      }

      return interrupted;
    });
}

export function turnHarness(entry: Entry, providerTurn: string, transcript: string) {
  return { harness: "codex" as const, transcript, sessionId: entry.codexId, offset: 0, providerTurn };
}

function itemJournaled(entry: Entry, notification: ServerNotification, item: Item | undefined) {
  entry.mapper.rememberImages(item);

  if (item?.content.case !== "userMessage" || notification.method !== "item/completed") return;
  // The journal can redact the client ID. Use the original only after appending the matching item.
  const echo = notification.params.item;

  if (echo.type === "userMessage" && echo.id === item.itemId && echo.clientId && entry.mentions.delete(echo.clientId))
    entry.completedMentions.add(echo.clientId);
}

function mapNotification(entry: Entry, next: ServerNotification): ThreadEventInit[] {
  if (next.method === "turn/started") {
    const id = next.params.turn.id;

    // Keep a delayed notification in the raw timeline without restarting the turn or its usage counters.
    if (entry.activeTurns.get(id)?.publishedTurnId || entry.finishedTurns.has(id))
      return [{ rawJson: JSON.stringify(next) }];
  }

  if (next.method === "item/started" || next.method === "item/completed") {
    const { turnId, item } = next.params;
    const bound = entry.activeTurns.get(turnId);

    // When voice joins a command, Codex echoes speech as a private steering
    // envelope on that turn. Its separate transcript is the visible message.
    if (
      bound?.command &&
      item.type === "userMessage" &&
      !item.clientId &&
      item.content[0]?.type === "text" &&
      item.content[0].text.trimStart().startsWith("<realtime_delegation>")
    )
      return [];

    // Only the original input echoed on the native turn returned by turn/start proves this command ran.
    if (
      item.type === "userMessage" &&
      bound?.command &&
      bound.publishedTurnId === undefined &&
      item.clientId === bound.platformId
    ) {
      const start = entry.mapper.beginTurn(turnId, JSON.stringify({ recoveredFrom: next.method, itemId: item.id }));

      return [start, ...entry.mapper.map(next)];
    }
  }

  return entry.mapper.map(next);
}

/** New rollout items of turns started in this process, as the notification the mapper reads. */
const rolloutItems = (entry: Entry): ServerNotification[] => {
  const rollout = entry.rollout;

  if (!rollout) return [];
  const items: ServerNotification[] = [];

  for (const line of rollout.tail.read()) {
    if (line.kind === "turn") {
      // Turns of other processes (forked or resumed history) are skipped.
      rollout.turn = !line.ended && entry.platformTurn(line.turnId) ? line.turnId : undefined;

      if (line.ended && entry.activeTurns.has(line.turnId)) rollout.ended.add(line.turnId);
    } else if (rollout.turn) {
      items.push({
        method: "rawResponseItem/completed",
        params: { threadId: entry.codexId, turnId: rollout.turn, item: line.item },
      });
    }
  }

  return items;
};

export function threadEvents(ctx: CodexThreadContext) {
  const { options, journal } = ctx;
  const suppressNativeTurn = nativeTurnFence(ctx);

  /** Read on item notifications; before turn/completed, until the turn's end is in the file (written asynchronously). */
  const fromRollout = (entry: Entry, notification: ServerNotification) =>
    Effect.gen(function* () {
      if (notification.method === "item/started" || notification.method === "item/completed")
        return rolloutItems(entry);

      if (notification.method !== "turn/completed" || !entry.rollout) return [];
      const turnId = notification.params.turn.id;
      const items = rolloutItems(entry);

      for (let attempt = 0; !entry.rollout.ended.has(turnId) && attempt < 40; attempt++) {
        yield* Effect.sleep("25 millis");
        items.push(...rolloutItems(entry));
      }

      return items;
    });

  const recordNotification = (entry: Entry, notification: ServerNotification, fromTail = false) =>
    Effect.gen(function* () {
      if (yield* suppressNativeTurn(entry, notification)) return [];
      warnLateEvent(ctx, entry, notification);

      if (notification.method === "thread/settings/updated")
        Object.assign(entry, ctx.mediaForModel?.(notification.params.threadSettings.model));

      if (notification.method === "model/rerouted" && !entry.finishedTurns.has(notification.params.turnId))
        Object.assign(entry, ctx.mediaForModel?.(notification.params.toModel));

      // Stop/steer can race rollout reconciliation and journal enrichment. The provider has already ended.
      if (notification.method === "turn/completed") {
        const id = notification.params.turn.id;

        if (entry.finishedTurns.has(id)) return [];
        const bound = entry.activeTurns.get(id);

        if (bound) bound.ending = true;
        entry.turnStartPublication.unavailable(notification.params.turn.id);
      }

      // Codex keeps the HTTP endpoints for the next turn, including across unsubscribe/resume.
      if (notification.method === "thread/closed" && !entry.activeTurns.size)
        ctx.connectorMcp?.releaseIdle(entry.platformId);

      const notifications = [...(yield* fromRollout(entry, notification)), notification];

      const recorded = [];

      // Enrich and journal each notification before mapping the next: a cell can emit several outputs.
      for (const next of notifications) {
        yield* Effect.promise(() => entry.mapper.prepare(next));

        // Native raw items duplicate the authoritative rollout tail when raw usage metadata is enabled.
        const mapped =
          !fromTail && next === notification && next.method === "rawResponseItem/completed" && entry.rollout
            ? [{ rawJson: JSON.stringify(next) }]
            : next.method === "thread/realtime/transcript/done"
              ? voiceTranscript(next.params)
              : mapNotification(entry, next);

        const inits = mapped.map((init) => withUserMentions(init, entry.mentions, entry.completedMentions));

        // Mapping turn/started establishes its platform id before we record the recovery source.
        if (next.method === "turn/started" && entry.rolloutPath && inits[0]?.body?.case === "turnStarted") {
          const codexTurn = next.params.turn.id;
          const turnId = entry.platformTurn(codexTurn);

          if (turnId) {
            yield* journal
              .noteHarness(entry.platformId, turnId, turnHarness(entry, codexTurn, entry.rolloutPath))
              .pipe(Effect.ignore);
          }
        }

        for (const init of inits) {
          const append =
            options.recordEvent?.(journal, entry.platformId, init) ?? journal.append(entry.platformId, init);

          const start = init.body?.case === "turnStarted" && init.body.value.providerTurnRef;
          // A failed recovery must release waiting tools and still let the original echo reach the journal.
          const event = yield* start ? append.pipe(Effect.orElseSucceed(() => undefined)) : append;

          if (!event) {
            if (start) entry.turnStartPublication.unavailable(start);
            continue;
          }

          if (event.body.case === "itemCompleted") itemJournaled(entry, next, event.body.value.item);

          if (start) ctx.projectSecrets?.beginTurn(entry.platformId, entry.codexId, start);

          if (event.body.case === "turnFinished" && next.method === "turn/completed") {
            entry.finishTurn(next.params.turn.id);
          }

          options.publish(event);

          if (start) entry.turnStartPublication.published(start, event.turnId);
          recorded.push(event);
        }
      }

      return recorded;
    });

  // A provider wake-up may precede the notification for a requested turn. Only the RPC response
  // identifies the requested turn; preserve notification order until that binding is known.
  const record = (entry: Entry, notification?: ServerNotification) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        entry.recordingNotifications = true;
      }),
      () =>
        Effect.gen(function* () {
          if (notification) entry.pendingNotifications.push(notification);

          if (entry.pendingTurns.size > 0) return [];
          const pending = entry.pendingNotifications.splice(0);

          const recorded = yield* Effect.forEach(pending, (next) =>
            recordNotification(entry, next).pipe(
              Effect.orElseSucceed(() => {
                if (next.method === "turn/started") entry.turnStartPublication.unavailable(next.params.turn.id);

                return [];
              }),
            ),
          );

          return recorded.flat();
        }),
      () =>
        Effect.sync(() => {
          entry.recordingNotifications = false;

          if (!notification) options.onActivitySettled?.();
        }),
    ).pipe(entry.recording.withPermit);

  const drainRollout = (entry: Entry) =>
    Effect.gen(function* () {
      for (const item of rolloutItems(entry)) yield* recordNotification(entry, item, true);
    });

  return { record, drainRollout };
}

export function threadExit(ctx: CodexThreadContext) {
  const { options, journal, codex, byPlatform } = ctx;

  /**
   * The app-server exited on its own: every turn it ran ends the way its rollout says, else as failed in the
   * harness (its process is gone). Background processes died with it (the host closes them when it restarts
   * the runtime).
   */
  const settleAfterExit = (code: number | null) =>
    Effect.gen(function* () {
      for (const entry of byPlatform.values()) {
        // The RPC response can be the final frame. Its continuation also drains any events
        // that arrived before we knew which provider turn belonged to this command.
        if (entry.pendingTurns.size) yield* Effect.promise(() => Promise.all(entry.pendingTurns));
        yield* entry.recording.withPermit(Effect.void);
        entry.turnStartPublication.close();
        ctx.connectorMcp?.releaseIdle(entry.platformId);
        entry.mentions.clear();
        entry.completedMentions.clear();
      }

      const protectedSession =
        ctx.projectSecrets?.sawProjectSecret() ||
        (yield* Effect.forEach([...byPlatform.values()], (entry) =>
          journal.hasProjectSecretHistory(entry.platformId, entry.codexId),
        ).pipe(
          Effect.map((marked) => marked.some(Boolean)),
          Effect.orElseSucceed(() => true),
        ));

      // The last line that says what went wrong (warnings are noise here).
      const stderr = protectedSession
        ? undefined
        : codex
            .stderrTail()
            .split("\n")
            .filter((line) => /error|panic|fatal/i.test(line))
            .at(-1)
            ?.slice(0, 500);

      const running = new Set<string>();

      for (const entry of byPlatform.values())
        for (const turn of entry.activeTurns.values()) running.add(`${entry.platformId}/${turn.platformId}`);

      const open = (yield* journal.openTurns()).filter((t) => running.has(`${t.threadId}/${t.turnId}`));

      for (const turn of open) {
        const { events } = yield* reconcileTurn(turn, {
          outcome: TurnOutcome.FAILED,
          source: TurnEndSource.HARNESS,
          reason: `harness process exited (code ${code ?? "?"})${stderr ? `: ${stderr}` : ""}`,
          errorCode: "process_exit",
        }).pipe(Effect.provideService(Journal, journal));

        for (const event of events) options.publish(event);
      }

      for (const entry of byPlatform.values())
        for (const codexTurn of entry.activeTurns.keys()) entry.finishTurn(codexTurn);

      for (const entry of byPlatform.values()) entry.suppressedNativeTurns?.clear();
      ctx.failure = `codex app-server exited (code ${code ?? "?"})${stderr ? `: ${stderr}` : ""}`;
    });

  return settleAfterExit;
}

/** Speech has no native turn ID. Delegated work has its own ordinary provider turn. */
function voiceTranscript({ role, text }: v2.ThreadRealtimeTranscriptDoneNotification): ThreadEventInit[] {
  if ((role !== "user" && role !== "assistant") || !text.trim() || text.length > 100_000) return [];

  const item = {
    itemId: Bun.randomUUIDv7(),
    status: ItemStatus.COMPLETED,
    content:
      role === "user"
        ? { case: "userMessage" as const, value: { text, voiceTranscript: true } }
        : { case: "agentMessage" as const, value: { text } },
  };

  return [{ body: { case: "itemCompleted", value: { item } } }];
}
