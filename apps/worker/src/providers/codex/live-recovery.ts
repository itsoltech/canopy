import { ItemStatus } from "@canopy/contracts";
import { Effect, Schedule } from "effect";
import { protectedRecord, reconcileEvents } from "../reconcile.ts";
import type { threadEvents } from "./thread-events.ts";
import type { CodexThreadContext, Entry } from "./thread-types.ts";
import { readCodexTurn } from "./transcript.ts";

type Drain = ReturnType<typeof threadEvents>["drainRollout"];

function current(ctx: CodexThreadContext, entry: Entry) {
  return (
    ctx.byPlatform.get(entry.platformId) === entry &&
    ctx.byCodex.get(entry.codexId) === entry &&
    !entry.pendingTurns.size &&
    !entry.pendingNotifications.length
  );
}

/** Give normal notifications a full polling interval to win. Only an explicit native end is evidence. */
export function watchRolloutEnds(ctx: CodexThreadContext, drain: Drain) {
  const observed = new WeakMap<Entry, Set<string>>();

  const poll = Effect.gen(function* () {
    for (const entry of ctx.byPlatform.values()) {
      if (!entry.activeTurns.size || !entry.rollout || !current(ctx, entry)) continue;

      const inspect = Effect.gen(function* () {
        if (!current(ctx, entry) || !entry.activeTurns.size) return;
        yield* drain(entry);
        const previous = observed.get(entry);
        const ends = new Set(entry.rollout?.ended);
        observed.set(entry, ends);

        return [...ends].filter((id) => previous?.has(id));
      }).pipe(
        entry.recording.withPermit,
        Effect.catchCause(() => Effect.succeed(undefined)),
      );

      const missed = yield* inspect;

      for (const id of missed ?? []) yield* recover(ctx, entry, id).pipe(Effect.ignore);
    }
  });

  return poll.pipe(Effect.repeat(Schedule.spaced(ctx.options.rolloutPollMs ?? 5_000)));
}

function recover(ctx: CodexThreadContext, entry: Entry, id: string) {
  return Effect.gen(function* () {
    const { journal, options } = ctx;
    const { platformId: threadId, rolloutPath } = entry;
    const turnId = entry.platformTurn(id);

    if (!id || !turnId || !rolloutPath || !entry.activeTurns.has(id)) return;

    // Reading a long history must not stall live notifications. Recheck the binding and journal afterwards.
    const raw = yield* Effect.tryPromise(() => readCodexTurn(rolloutPath, 0, id, turnId, entry.codexId));

    if (raw?.end?.providerTurnRef !== id) return;

    yield* Effect.gen(function* () {
      const bound = entry.activeTurns.get(id);

      if (!current(ctx, entry) || bound?.platformId !== turnId) return;
      const open = (yield* journal.openTurns()).find((t) => t.threadId === threadId && t.turnId === turnId);
      const harness = open?.harness;

      if (
        !open ||
        harness?.harness !== "codex" ||
        harness.sessionId !== entry.codexId ||
        harness.providerTurn !== id ||
        harness.transcript !== rolloutPath
      )
        return;
      const record = yield* protectedRecord(journal, open, raw);

      if (!record?.end || !current(ctx, entry) || entry.platformTurn(id) !== turnId) return;

      bound.ending = true;
      entry.turnStartPublication.unavailable(id);

      // Unlike process-exit reconciliation, live commands without an exit can still stream output.
      const completed = new Set(
        record.items.flatMap((item) => (item.itemId && item.status !== ItemStatus.IN_PROGRESS ? [item.itemId] : [])),
      );

      const background = entry.mapper.toBackground(id, JSON.stringify({ reconciled: "codex transcript" }), completed);

      const running = new Set(
        background.flatMap(({ body }) => {
          const content = body?.case === "itemStarted" && body.value.item?.content;

          return content && content.case === "backgroundTask" ? [content.value.sourceItemId] : [];
        }),
      );

      const events = reconcileEvents(open, record, { ...record.end, reason: "Codex ended the turn" });

      for (const init of [...background, ...events]) {
        if (init.body?.case === "itemCompleted" && running.has(init.body.value.item?.itemId)) continue;
        const append = options.recordEvent?.(journal, threadId, init) ?? journal.append(threadId, init);
        const event = yield* append;

        if (event.body.case === "turnFinished") entry.finishTurn(id);

        options.publish(event);
      }

      options.onActivitySettled?.();
    }).pipe(entry.recording.withPermit);
  });
}
