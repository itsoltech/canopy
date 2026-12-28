import { expect, test } from "bun:test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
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
import { dockerAvailable } from "@canopy/db/testing";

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

test.skipIf(!dockerAvailable)(
  "bounded foreground and persisted windows prefetch missing work without losing their checkpoint",
  async () => {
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
      await store.query(
        `INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq)
      VALUES(md5($1 || ':1')::uuid,$1::uuid,1,'completed','user',$2::uuid,'{"text":"Turn 1"}',1,200)`,
        [thread, gateway.userId],
      );
      // Automatic goal continuations have no prompt. Their turns can arrive pages before their replies.
      await store.query(
        `INSERT INTO turns(id,thread_id,ordinal,status,trigger,goal_id,input,first_seq,last_seq)
      SELECT md5($1 || ':' || n)::uuid,$1::uuid,n,'completed','provider',$2::uuid,'{}',n*200-199,n*200
      FROM generate_series(2,3) n`,
        [thread, goal],
      );
      await store.query(
        `INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      SELECT $1::uuid,'item-' || n,md5($1 || ':' || ((n+199)/200))::uuid,'agentMessage','completed',
        jsonb_build_object('itemId','item-' || n,'agentMessage',jsonb_build_object('text','Saved message')),n,n
      FROM generate_series(1,600) n`,
        [thread],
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

      const feed = (snapshot: ui.ThreadSnapshot) =>
        new FeedBuilder().build({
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
      expect(initial.turns).toHaveLength(3);
      let state = fromBinary(ui.ThreadSnapshotSchema, toBinary(ui.ThreadSnapshotSchema, threadCacheTail(initial)));
      const checkpoint = state.cursor;
      const gaps = feed(state).filter((row) => row.kind === "work-gap");
      expect(gaps).toHaveLength(3);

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
      expect(mobileReplies(state)).toEqual([[goal, "item-600"]]);

      for (let count = 0; count < 8; count++) {
        const rows = feed(state);

        if (!hasWorkHistoryGap(rows, 0, rows.length)) break;
        const page = await read(state);
        expect(page.items.length).toBeLessThanOrEqual(128);
        state = prependThreadPage(state, page, checkpoint);
        expect(state.cursor).toBe(checkpoint);

        if (count === 0)
          expect(mobileReplies(state)).toEqual([
            [goal, "item-400"],
            [goal, "item-600"],
          ]);
      }

      expect(state.items).toHaveLength(600);
      expect(state.historyItemsHasMore).toBe(false);
      expect(mobileReplies(state)).toEqual([
        ["Turn 1", "item-200"],
        [goal, "item-400"],
        [goal, "item-600"],
      ]);
      expect(feed(state).some((row) => row.kind === "work-gap")).toBe(false);
      expect(feed(state).filter((row) => row.kind === "answer" && row.row)).toHaveLength(3);
    } finally {
      await gateway.close();
    }
  },
  60000,
);
