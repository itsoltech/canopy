import { claudeSessionHome, hasClaudeSessionHistory } from "../providers/claude/session-state.ts";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AdvisorSeverity,
  AdvisorTrigger,
  ItemSchema,
  Provider,
  ThreadTransferSessionSchema,
  ThreadSpecSchema,
  ItemDeltaField,
  ItemStatus,
  TurnOutcome,
} from "@canopy/contracts";
import { WORKER_OOM_CONTINUATION } from "@canopy/domain";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { Journal, type ThreadEventInit } from "./journal.ts";

const dir = tempDir("canopy-journal-");
let n = 0;
const freshPath = () => join(dir, `journal-${++n}.db`);

/** Runs a program against the journal file, opening and closing it around the run (like a process lifetime). */
const withJournal = <A, E>(path: string, program: (journal: Journal["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const journal = yield* Journal;

      return yield* program(journal);
    }).pipe(Effect.provide(Journal.layer(path))),
  );

const delta = (chunk: string): ThreadEventInit => ({
  turnId: "turn-1",
  body: { case: "itemDelta", value: { itemId: "m1", field: ItemDeltaField.TEXT, chunk } },
});

describe("Journal", () => {
  test("turn admission survives completion, ACK and reopening without a command result", async () => {
    const path = freshPath();
    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.hasStartedTurn("thread", "turn")).toBe(false);
        yield* j.append("thread", { turnId: "turn", body: { case: "turnStarted", value: {} } });

        const end = yield* j.append("thread", {
          turnId: "turn",
          body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
        });

        yield* j.ack("thread", end.journalSeq);
      }),
    );
    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.hasStartedTurn("thread", "turn")).toBe(true);
        expect(yield* j.hasStartedTurn("other", "turn")).toBe(false);
        expect(yield* j.openTurns()).toEqual([]);
        expect(yield* j.pending(new Map())).toEqual([]);
        expect(yield* j.commandResult("turn")).toBeUndefined();
      }),
    );
  });

  test("a downgraded worker receives only actionable advisor notes it still owns", async () => {
    const path = freshPath();
    const thread = "reviewed-thread";

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        const save = (turnId: string, trigger: AdvisorTrigger, severity: AdvisorSeverity, gatewayFollowup = false) =>
          Effect.gen(function* () {
            const itemId = turnId + "/" + trigger;

            const item = create(ItemSchema, {
              itemId,
              status: ItemStatus.IN_PROGRESS,
              content: {
                case: "advisorConsultation",
                value: { trigger, severity, question: "Evaluate", advice: itemId, gatewayFollowup },
              },
            });

            yield* j.startAdvisor(thread, itemId, turnId, item);
            item.status = ItemStatus.COMPLETED;
            yield* j.completeAdvisor(thread, itemId, item);
          });

        for (const turnId of ["clean", "minor", "gateway", "local"])
          yield* j.append(thread, { turnId, body: { case: "turnStarted", value: {} } });

        yield* save("clean", AdvisorTrigger.PLAN_REVIEW, AdvisorSeverity.CONCERN);
        yield* save("clean", AdvisorTrigger.DIFF_REVIEW, AdvisorSeverity.NONE);
        yield* save("minor", AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.NIT);
        yield* save("gateway", AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.BLOCKER, true);
        yield* save("local", AdvisorTrigger.FINAL_REVIEW, AdvisorSeverity.CONCERN);
      }),
    );

    // This is the pending-note query understood by workers that cannot interpret severity or FINAL_REVIEW.
    using db = new Database(path, { readonly: true });

    const legacy = db
      .query<{ turn_id: string }, [string]>(`
      SELECT a.turn_id FROM advisor_consultations a WHERE a.thread_id=? AND a.completed=1 AND a.automatic=1
        AND NOT EXISTS (SELECT 1 FROM started_turns s WHERE s.thread_id=a.thread_id AND s.turn_id=a.delivery_turn)
    `)
      .all(thread);

    expect(legacy).toEqual([{ turn_id: "local" }]);

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        const expected = "local/" + AdvisorTrigger.FINAL_REVIEW;
        expect((yield* j.advisorNotes(thread, "next", () => true)).map((item) => item.itemId)).toEqual([expected]);
        expect(yield* j.legacyAdvisorReview(thread, "clean/" + AdvisorTrigger.DIFF_REVIEW)).toBeUndefined();
        expect(yield* j.legacyAdvisorReview(thread, expected)).toEqual({ question: "Evaluate", advice: expected });
      }),
    );
  });

  test("provider preparation survives ACK and reopening, then rejects an earlier visit to the same native session", async () => {
    const path = freshPath();

    const thread = create(ThreadSpecSchema, {
      threadId: "switched",
      provider: Provider.CODEX,
      providerProfileId: "other",
      providerThreadId: "shared",
      providerBindingId: "first-visit",
    });

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.sourceJournalSeq(thread.threadId)).toBe(0n);
        expect(yield* j.sourceAcknowledged(thread.threadId, 0n)).toBe(true);
        const event = yield* j.append(thread.threadId, delta("source"));
        expect(yield* j.sourceAcknowledged(thread.threadId, event.journalSeq)).toBe(false);
        yield* j.ack(thread.threadId, event.journalSeq);
        expect(yield* j.sourceAcknowledged(thread.threadId, event.journalSeq)).toBe(true);
        yield* j.rememberRequest(thread.threadId, "source request");
        yield* j.rememberPreparedProvider(
          thread,
          thread.providerBindingId,
          thread.providerThreadId,
          true,
          event.journalSeq,
        );
      }),
    );

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.providerSwitchResult(thread, thread.providerBindingId)).toEqual({
          providerThreadId: "shared",
          resumed: true,
          sourceJournalSeq: 1n,
        });
        expect(yield* j.recoveryInstructions(thread.threadId)).toContain("source request");
        expect(yield* j.providerMatches(thread)).toBe(true);
        expect(yield* j.recoveryInstructions(thread.threadId)).toBe("");
        const second = { ...thread, providerBindingId: "second-visit" };
        yield* j.rememberPreparedProvider(second, second.providerBindingId, second.providerThreadId, true, 1n);
        expect(yield* j.providerMatches(second)).toBe(true);
      }),
    );

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.providerMatches(thread)).toBe(false);
        const current = { ...thread, providerBindingId: "second-visit" };
        expect(yield* j.providerMatches(current)).toBe(true);
        yield* j.append(thread.threadId, {
          body: {
            case: "threadReady",
            value: { providerThreadId: "clean", replacesProviderThreadId: current.providerThreadId },
          },
        });
        expect(yield* j.providerMatches(current)).toBe(false);
        expect(yield* j.providerMatches({ ...current, providerThreadId: "clean" })).toBe(true);
        expect((yield* j.providerSwitchResult(current, current.providerBindingId))?.providerThreadId).toBe("shared");
      }),
    );
  });

  test("an interrupted return transfer fences both bindings until its verified checkout is used", async () => {
    const path = freshPath();

    const old = create(ThreadSpecSchema, {
      threadId: "moved",
      provider: Provider.CODEX,
      providerProfileId: "account",
      providerThreadId: "native",
      providerBindingId: "previous",
      cwd: "first",
    });

    const next = { ...old, provider: Provider.CLAUDE, providerBindingId: "move", cwd: "second" };

    const moved = create(ThreadTransferSessionSchema, {
      threadId: old.threadId,
      provider: "claude",
      profileId: old.providerProfileId,
      providerThreadId: old.providerThreadId,
      providerBindingId: "move",
    });

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.providerMatches(next)).toBe(false);
        yield* j.rememberPreparedProvider(old, old.providerBindingId, old.providerThreadId, true, 0n);
        expect(yield* j.providerMatches(old)).toBe(true);
        yield* j.stageTransferBindings("move", next.cwd, [moved]);
      }),
    );

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.providerMatches(old)).toBe(false);
        expect(yield* j.providerMatches(next)).toBe(false);
        yield* j.cancelTransferBindings("move");
        expect(yield* j.providerMatches(old)).toBe(true);
        yield* j.stageTransferBindings("move", next.cwd, [moved]);
        yield* j.verifyTransferBindings("move", [
          { thread: moved.threadId, session: moved.providerThreadId, home: "target-home" },
        ]);
      }),
    );

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.providerMatches({ ...next, cwd: old.cwd })).toBe(false);
        expect(yield* j.providerMatches({ ...next, providerThreadId: "other-native" })).toBe(false);
        expect(yield* j.providerMatches(next)).toBe(true);
        expect(yield* claudeSessionHome(j, next.threadId, next.providerThreadId)).toBe("target-home");
        expect(yield* hasClaudeSessionHistory(j, next.threadId, next.providerThreadId)).toBe(true);
        expect(yield* j.committedTransferBinding("move")).toBe(true);
        expect(yield* j.providerMatches(old)).toBe(false);
      }),
    );
  });

  test("Stop overtaking bot admission survives reopening and fences a replayed run", async () => {
    const path = freshPath();
    await withJournal(path, (j) => j.noteInterrupt("bot", "stopped"));
    await withJournal(path, (j) =>
      Effect.gen(function* () {
        expect(yield* j.admitBotTurn("run-stopped", "bot", "stopped")).toBeUndefined();
        expect(yield* j.admitBotTurn("run-stopped", "bot", "stopped")).toBeUndefined();
        expect(yield* j.openTurns()).toEqual([]);
        expect(yield* j.admitBotTurn("run-next", "bot", "next")).toBeDefined();
        expect((yield* j.openTurns()).map((t) => t.turnId)).toEqual(["next"]);
      }),
    );
  });

  test("append assigns increasing journal_seq per thread and unique event ids", async () => {
    const events = await withJournal(freshPath(), (j) =>
      Effect.all([j.append("t1", delta("a")), j.append("t1", delta("b")), j.append("t2", delta("c"))]),
    );

    expect(events.map((e) => [e.threadId, e.journalSeq])).toEqual([
      ["t1", 1n],
      ["t1", 2n],
      ["t2", 1n],
    ]);
    expect(new Set(events.map((e) => e.eventId)).size).toBe(3);
    expect(events[0]?.occurredAt).toBeDefined();
  });

  test("survives reopening: same journal id, unacked events kept, seq continues after full ack", async () => {
    const path = freshPath();

    const first = await withJournal(path, (j) =>
      Effect.gen(function* () {
        yield* j.append("t1", delta("a"));
        yield* j.append("t1", delta("b"));
        yield* j.ack("t1", 2n); // everything acked
        yield* j.append("t2", delta("x"));

        return j.journalId;
      }),
    );

    const [journalId, cursors, next] = await withJournal(path, (j) =>
      Effect.all([Effect.succeed(j.journalId), j.cursors(), j.append("t1", delta("c"))]),
    );

    expect(journalId).toBe(first);
    expect(cursors).toEqual([{ threadId: "t2", lastSeq: 1n }]);
    expect(next.journalSeq).toBe(3n); // never reuses 1..2 although they were deleted
  });

  test("a new journal file gets a new journal id", async () => {
    const a = await withJournal(freshPath(), (j) => Effect.succeed(j.journalId));
    const b = await withJournal(freshPath(), (j) => Effect.succeed(j.journalId));
    expect(a).not.toBe(b);
  });

  test("pending: drops what the gateway already persisted, returns the rest in order", async () => {
    const pending = await withJournal(freshPath(), (j) =>
      Effect.gen(function* () {
        for (const chunk of ["a", "b", "c"]) yield* j.append("t1", delta(chunk));

        for (const chunk of ["x", "y"]) yield* j.append("t2", delta(chunk));
        // Welcome: t1 persisted up to 2, nothing known for t2 (e.g. a new journal id).
        const resend = yield* j.pending(new Map([["t1", 2n]]));

        return { resend, cursors: yield* j.cursors() };
      }),
    );

    expect(pending.resend.map((e) => `${e.threadId}:${e.journalSeq}`)).toEqual(["t1:3", "t2:1", "t2:2"]);
    expect(pending.cursors).toEqual([
      { threadId: "t1", lastSeq: 3n },
      { threadId: "t2", lastSeq: 2n },
    ]);
  });

  test("ack removes up to the cursor only", async () => {
    const result = await withJournal(freshPath(), (j) =>
      Effect.gen(function* () {
        for (const chunk of ["a", "b", "c"]) yield* j.append("t1", delta(chunk));
        const removed = yield* j.ack("t1", 2n);

        return { removed, left: yield* j.pending(new Map()) };
      }),
    );

    expect(result.removed).toBe(2);
    expect(result.left.map((e) => e.journalSeq)).toEqual([3n]);
  });

  test("remembers command results for redelivery and purges old ones", async () => {
    const path = freshPath();
    await withJournal(path, (j) => j.rememberCommand({ commandId: "c1", ok: false, errorCode: "THREAD_BUSY" }));

    const [remembered, unknown] = await withJournal(path, (j) =>
      Effect.all([j.commandResult("c1"), j.commandResult("c2")]),
    );

    expect(remembered).toMatchObject({ commandId: "c1", ok: false, errorCode: "THREAD_BUSY" });
    expect(unknown).toBeUndefined();

    const purged = await withJournal(path, (j) =>
      Effect.gen(function* () {
        yield* Effect.sleep("5 millis");

        return yield* j.purgeCommands(1);
      }),
    );

    expect(purged).toBe(1);
  });

  test("tracks background tasks until their end is journaled, across reopening", async () => {
    const path = freshPath();

    const task = (status: ItemStatus) => ({
      body: {
        case: "itemStarted" as const,
        value: {
          item: {
            itemId: "bg:1",
            status,
            content: { case: "backgroundTask" as const, value: { taskId: "1", command: "npm run dev" } },
          },
        },
      },
    });

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        yield* j.append("t1", task(ItemStatus.IN_PROGRESS));
        yield* j.append("t2", task(ItemStatus.IN_PROGRESS));
        yield* j.append("t2", {
          body: {
            case: "itemCompleted",
            value: {
              item: {
                itemId: "bg:1",
                status: ItemStatus.INTERRUPTED,
                content: { case: "backgroundTask", value: { taskId: "1" } },
              },
            },
          },
        });
      }),
    );
    const open = await withJournal(path, (j) => j.openBackgroundTasks());
    expect(
      open.map((o) => [
        o.threadId,
        o.item.itemId,
        o.item.content.case === "backgroundTask" && o.item.content.value.command,
      ]),
    ).toEqual([["t1", "bg:1", "npm run dev"]]);
  });

  test("tracks turns until their end is journaled, across reopening", async () => {
    const path = freshPath();
    await withJournal(path, (j) =>
      Effect.gen(function* () {
        yield* j.append("t1", { turnId: "u1", body: { case: "turnStarted", value: {} } });
        yield* j.append("t1", {
          turnId: "u1",
          body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
        });
        yield* j.append("t1", { turnId: "u2", body: { case: "turnStarted", value: {} } });
        yield* j.append("t2", { turnId: "u3", body: { case: "turnStarted", value: {} } });
        yield* j.append("t2", { turnId: "", body: { case: "turnStarted", value: {} } });
      }),
    );
    // Acked events are gone; the turn is still open (its end never came).
    await withJournal(path, (j) => j.ack("t1", 10n));
    expect(await withJournal(path, (j) => j.openTurns())).toEqual([
      { threadId: "t1", turnId: "u2", items: [], interruptRequested: false },
      { threadId: "t2", turnId: "u3", items: [], interruptRequested: false },
    ]);
  });

  test("keeps the harness record and the items of open turns until their end", async () => {
    const path = freshPath();

    const harness = {
      harness: "codex" as const,
      transcript: "/rollout.jsonl",
      sessionId: "c1",
      offset: 120,
      providerTurn: "",
    };

    await withJournal(path, (j) =>
      Effect.gen(function* () {
        yield* j.noteHarness("t1", "u1", harness);
        yield* j.append("t1", { turnId: "u1", body: { case: "turnStarted", value: {} } });
        yield* j.noteHarness("t1", "u1", { ...harness, providerTurn: "codex-turn" });
        yield* j.noteInterrupt("t1", "u1");

        const item = (id: string, status: ItemStatus) => ({
          itemId: id,
          status,
          content: { case: "agentMessage" as const, value: { text: id } },
        });

        yield* j.append("t1", {
          turnId: "u1",
          body: { case: "itemStarted", value: { item: item("a", ItemStatus.IN_PROGRESS) } },
        });
        yield* j.append("t1", {
          turnId: "u1",
          body: { case: "itemCompleted", value: { item: item("a", ItemStatus.COMPLETED) } },
        });
        yield* j.append("t1", {
          turnId: "u1",
          body: { case: "itemStarted", value: { item: item("b", ItemStatus.IN_PROGRESS) } },
        });
        // A late started event does not reopen a finished item; items of turns that are not open are not tracked.
        yield* j.append("t1", {
          turnId: "u1",
          body: { case: "itemStarted", value: { item: item("a", ItemStatus.IN_PROGRESS) } },
        });
        yield* j.append("t1", {
          turnId: "other",
          body: { case: "itemStarted", value: { item: item("c", ItemStatus.IN_PROGRESS) } },
        });
      }),
    );
    const [open] = await withJournal(path, (j) => j.openTurns());
    expect(open?.harness).toEqual({ ...harness, providerTurn: "codex-turn" });
    expect(open?.interruptRequested).toBe(true);
    expect(open?.items.map((i) => [i.item.itemId, i.done])).toEqual([
      ["a", true],
      ["b", false],
    ]);
    await withJournal(path, (j) =>
      j.append("t1", { turnId: "u1", body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } } }),
    );
    expect(await withJournal(path, (j) => j.openTurns())).toEqual([]);
  });

  test("retry context survives ACKs, a worker restart and repeated retries without crossing threads", async () => {
    const path = freshPath();
    const request = "Finish the migration without repeating completed side effects";

    await withJournal(path, (journal) =>
      Effect.gen(function* () {
        yield* journal.rememberRequest("thread-a", request);
        yield* journal.rememberRequest("thread-b", "Another request");
        yield* journal.ack("thread-a", 100n);
      }),
    );

    await withJournal(path, (journal) =>
      Effect.gen(function* () {
        yield* journal.rememberRequest("thread-a", "Continue");
        yield* journal.rememberRequest("thread-a", WORKER_OOM_CONTINUATION);
        expect(yield* journal.recoveryInstructions("thread-a")).toContain(JSON.stringify(request));
        expect(yield* journal.recoveryInstructions("thread-a")).not.toContain("Another request");
        expect(yield* journal.recoveryInstructions("unknown-thread")).toBe("");
        yield* journal.rememberRequest("thread-a", "A new task");
        expect(yield* journal.recoveryInstructions("thread-a")).not.toContain(request);
      }),
    );
  });
});
