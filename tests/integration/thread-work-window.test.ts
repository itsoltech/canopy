import { expect, test } from "bun:test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { startTestGateway } from "./support/gateway.ts";
import { FeedBuilder } from "../../apps/web/src/lib/features/threads/feed.ts";
import { hasWorkHistoryGap } from "../../apps/web/src/lib/features/threads/work-history.ts";
import {
  loadedTimelineRows,
  TimelineEntries,
  timelineRowKey,
  timelineRows,
} from "../../apps/mobile/src/features/threads/timeline-entries.ts";
import { TimelineLookup } from "../../apps/mobile/src/features/threads/timeline-lookup.ts";
import { visibleTurns } from "../../apps/mobile/src/features/threads/thread-turns.ts";
import { threadCacheTail } from "@canopy/client-state/thread-cache-tail";
import { prependThreadPage } from "@canopy/domain/history-pages";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";

/** Use the persisted gateway window, including the independent boundary that survives a live resume. */
function mobileReplies(snapshot: ui.ThreadSnapshot) {
  const turns = visibleTurns(snapshot);
  const lookup = new TimelineLookup();
  lookup.sync(snapshot, turns, snapshot.thread);
  const { rows, parents } = timelineRows(turns, snapshot.items);
  const entries = new TimelineEntries().build(snapshot.items, parents);
  const loaded = loadedTimelineRows(rows, entries, lookup.historyBoundary());

  return loaded.map((row) => {
    const answer = entries.get(timelineRowKey(row))?.findLast((entry) => entry.item?.content.case === "agentMessage");

    return ["item" in row ? undefined : row.inputText || row.goalId, answer?.item?.itemId];
  });
}

test("bounded foreground and persisted windows prefetch missing work without losing their checkpoint", async () => {
  const gateway = await startTestGateway();

  try {
    const store = new ComputerStore(gateway.runtime, gateway.userId, gateway.secretsKey);
    const project = (await gateway.api.createProject({ name: "Work windows" })).project!.id;

    const workspace = (
      await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/windows" })
    ).workspace!.id;

    const thread = (
      await gateway.api.createThread({ projectId: project, workspaceId: workspace, provider: Provider.CODEX })
    ).thread!.id;

    const goal = crypto.randomUUID();
    await store.query(
      `INSERT INTO goals(id,thread_id,objective,status,created_by) VALUES($1,$2,'Finish the work','active','provider')`,
      [goal, thread],
    );
    const turnIds = Array.from({ length: 4 }, () => crypto.randomUUID());
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq)
                VALUES(${turnIds[0]!},${thread},1,'completed','user',${gateway.userId},'{"text":"Turn 1"}',1,200)`;

            // Automatic goal continuations have no prompt. Their turns can arrive pages before their replies.
            for (let n = 2; n <= 4; n++) {
              yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,goal_id,input,first_seq,last_seq)
                  VALUES(${turnIds[n - 1]!},${thread},${n},'completed','provider',${goal},'{}',${n * 200 - 199},${n * 200})`;
            }

            for (let n = 1; n <= 800; n++) {
              const itemId = `item-${n}`;
              const turnId = turnIds[Math.floor((n - 1) / 200)]!;
              const content = JSON.stringify({ itemId, agentMessage: { text: "Saved message" } });
              yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
                  VALUES(${thread},${itemId},${turnId},'agentMessage','completed',${content},${n},${n})`;
            }
          }),
        ),
      ),
    );

    const read = async (base?: ui.ThreadSnapshot) => {
      const abort = new AbortController();

      try {
        for await (const update of gateway.api.watchThread(
          {
            threadId: thread,
            pageSize: 24,
            sequence: true,
            beforeTurnId: base?.historyBeforeTurnId ?? "",
            beforeItemId: base?.historyBeforeItemId ?? "",
            historyVersion: base?.historyVersion ?? "",
          },
          { signal: abort.signal, timeoutMs: 15000 },
        )) {
          if (update.change.case === "snapshot") return update.change.value;
        }

        throw new Error("Missing bounded window");
      } finally {
        abort.abort();
      }
    };

    const builder = new FeedBuilder();

    const feed = (snapshot: ui.ThreadSnapshot) =>
      builder.build({
        entries: snapshot.items.flatMap((entry) =>
          entry.item
            ? [
                {
                  id: entry.item.itemId,
                  turnId: entry.turnId,
                  firstSeq: entry.firstSeq,
                  item: entry.item,
                  fromThreadId: entry.fromThreadId,
                  inherited: entry.inherited,
                },
              ]
            : [],
        ),
        turns: snapshot.turns,
        notices: [],
        results: new Map(),
        steers: snapshot.steers,
        steering: [],
        working: false,
        inheritedEntries: [],
        inheritedTurns: [],
        historyOpen: false,
        openWork: new Set(),
        historyItemsHasMore: snapshot.historyItemsHasMore,
      });

    const initial = await read();
    expect(initial.items).toHaveLength(128);
    expect(initial.turns).toHaveLength(4);
    let state = fromBinary(ui.ThreadSnapshotSchema, toBinary(ui.ThreadSnapshotSchema, threadCacheTail(initial)));
    const checkpoint = state.cursor;
    const gaps = feed(state).filter((row) => row.kind === "work-gap");
    // Only the continuation closest to the loaded answer stands in for the two missing ones.
    expect(gaps.map((row) => row.turn.ordinal)).toEqual([1, 3, 4]);

    for (const gap of gaps.slice(0, -1))
      expect(feed(state).some((row) => row.key === `work:${gap.turn.id}`)).toBe(false);
    state = applyThreadUpdate(
      state,
      create(ui.ThreadUpdateSchema, {
        change: {
          case: "batch",
          value: {
            threadId: thread,
            epoch: state.syncCursor!.epoch,
            baseSeq: state.syncCursor!.appliedSeq,
            appliedSeq: state.syncCursor!.appliedSeq,
            headSeq: state.syncCursor!.appliedSeq,
            caughtUp: true,
          },
        },
      }),
    );
    expect(feed(state).filter((row) => row.kind === "work-gap")).toHaveLength(3);
    expect(mobileReplies(state)).toEqual([[goal, "item-800"]]);

    for (let count = 0; count < 8; count++) {
      const rows = feed(state);

      if (!hasWorkHistoryGap(rows, 0, rows.length)) break;
      const page = await read(state);
      expect(page.items.length).toBeLessThanOrEqual(128);
      state = prependThreadPage(state, page, checkpoint);
      expect(state.cursor).toBe(checkpoint);

      if (count === 0)
        expect(mobileReplies(state)).toEqual([
          [goal, "item-600"],
          [goal, "item-800"],
        ]);
    }

    expect(state.items).toHaveLength(800);
    expect(state.historyItemsHasMore).toBe(false);
    expect(mobileReplies(state)).toEqual([
      ["Turn 1", "item-200"],
      [goal, "item-400"],
      [goal, "item-600"],
      [goal, "item-800"],
    ]);
    expect(feed(state).some((row) => row.kind === "work-gap")).toBe(false);
    expect(feed(state).filter((row) => row.kind === "answer" && row.row)).toHaveLength(4);

    // A queued turn can run after a goal continuation that got a higher ordinal.
    // Keep the execution order even when only the queued turn's answer is on disk.
    await store.query("UPDATE turns SET ordinal=5 WHERE thread_id=$1 AND ordinal=3", [thread]);
    const cached = threadCacheTail(await read());

    const startOrder = (snapshot: ui.ThreadSnapshot) =>
      feed(snapshot).flatMap((row) =>
        row.kind === "timeline" && row.row.kind === "turn-start" ? [row.row.turn.ordinal] : [],
      );

    expect(startOrder(cached)).toEqual([1, 5, 4]);
    expect(feed(cached).some((row) => row.kind === "work-gap" && row.turn.ordinal === 5)).toBe(true);
    expect(feed(cached).some((row) => row.kind === "work" && row.turn.ordinal === 5)).toBe(false);
    const expanded = prependThreadPage(cached, await read(cached));
    expect(startOrder(expanded)).toEqual([1, 2, 5, 4]);
    expect(
      feed(expanded)
        .filter((row) => row.kind === "answer" && row.row)
        .map((row) => row.key),
    ).toEqual([`answer:${state.turns[2]!.id}`, `answer:${state.turns[3]!.id}`]);
  } finally {
    await gateway.close();
  }
}, 60000);
