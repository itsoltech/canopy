import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { NotFound, toUiDelivery, toUiGoal, toUiSchedule, toUiSteer, toUiTurn, turnEffort } from "../store/index.ts";
import { coreState } from "./core-context.ts";
import { coreCheckProvider, coreStartThread } from "./core-threads.ts";
import type { GatewayCore } from "./core.ts";
import { OWNER_FEEDS } from "./owner-feeds.ts";
import { coreBackgroundFailure, coreBroadcastThread, coreRun } from "./core-broadcast.ts";
import { coreGoals } from "./core-goals.ts";
import { coreSteers } from "./core-messages.ts";
import { coreCheckModel, coreProfileModels } from "./core-models.ts";
import { coreBus } from "./core-schedules.ts";
import { coreUiThread } from "./core-titles.ts";
import { threadHistory, type ThreadHistoryQuery } from "./thread-history.ts";
import { followOverviewHeads } from "./overview-thread-heads.ts";

export interface CoreWatchMethods {
  movedHistory(threadId: string): Promise<ui.ThreadSnapshot | undefined>;
  createMovedThread(
    request: ui.CreateThreadRequest,
    id: string,
    prepare: () => Promise<void>,
    memoryAudience?: string,
    native?: { bindingId: string },
  ): Promise<void>;
  watchThread(
    threadId: string,
    signal: AbortSignal,
    mirrorCursor?: string,
    includeCursor?: boolean,
    history?: ThreadHistoryQuery,
  ): AsyncGenerator<ui.ThreadUpdate>;
  watchOverview(
    signal: AbortSignal,
    includeSnapshot?: boolean,
    headIds?: readonly string[],
    watchMemoryHabits?: boolean,
  ): AsyncGenerator<ui.OverviewUpdate>;
}

export const coreWatchMethods: CoreWatchMethods = {
  /** The history a thread had on the linked computer it moved from (docs/linked-computers.md, stage 8). */
  async movedHistory(this: GatewayCore, threadId: string): Promise<ui.ThreadSnapshot | undefined> {
    const rows = await this[coreState].actions.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{
          history: Uint8Array;
        }>`SELECT history FROM computer_moved_threads WHERE thread_id = ${threadId}`;
      }),
    );

    return rows[0] ? fromBinary(ui.ThreadSnapshotSchema, rows[0].history) : undefined;
  },

  /**
   * A thread moved here keeps its id. `prepare` writes its history and handoff note before the worker starts
   * its new session; a retry after a restart finds the thread and repeats only the idempotent steps.
   */
  async createMovedThread(
    this: GatewayCore,
    request: ui.CreateThreadRequest,
    id: string,
    prepare: () => Promise<void>,
    memoryAudience?: string,
    /** The thread continues a harness session already on its worker: no CreateThread (docs/thread-transfers.md). */
    native?: { bindingId: string },
  ): Promise<void> {
    // A missing row is expected on first creation; creation checks the durable identity.
    const existing = await coreRun(this, (s) => s.thread(id)).catch((cause: unknown) => {
      if (!(cause instanceof NotFound)) coreBackgroundFailure(this, "Could not check the existing moved thread")(cause);
    });

    if (existing) {
      await prepare();
      // Read again: preparing a native continuation installs the session it resumes.
      const current = await coreRun(this, (s) => s.thread(id));

      if (native) await coreBroadcastThread(this, id);
      else if (current.status === "creating" && !current.provider_thread_id) await coreStartThread(this, current);

      return;
    }

    await coreCheckProvider(this, request);

    const where = {
      workspaceId: request.workspaceId,
      provider: request.provider,
      profileId: request.providerProfileId,
    };

    // The model may not exist here: the thread then continues with the instance's default.
    const known = await coreCheckModel(this, where, request.model, request.effort).then(
      () => true,
      () => false,
    );

    const chosen = known ? request : create(ui.CreateThreadRequestSchema, { ...request, model: "", effort: "" });
    await coreCheckModel(this, where, chosen.model, "", chosen.serviceTier);
    const effort = turnEffort((await coreProfileModels(this, where)).models, chosen.model, chosen.effort);
    await coreRun(this, (s) =>
      s.createThread(
        this[coreState].options.userId,
        { ...chosen, effort },
        { id, providerBindingId: native?.bindingId ?? "" },
        memoryAudience ? { memoryAudience } : undefined,
      ),
    );
    await prepare();

    if (native) await coreBroadcastThread(this, id);
    else await coreStartThread(this, await coreRun(this, (s) => s.thread(id)));
  },

  /** Snapshot first, then live updates after it (subscribe before reading, skip what the snapshot has). */
  async *watchThread(
    this: GatewayCore,
    threadId: string,
    signal: AbortSignal,
    mirrorCursor = "",
    includeCursor = false,
    history?: ThreadHistoryQuery,
  ): AsyncGenerator<ui.ThreadUpdate> {
    const subscription = this.hub.subscribeThread(threadId);
    const close = () => subscription.close();
    signal.addEventListener("abort", close, { once: true });

    if (signal.aborted) close();

    try {
      const paging = !!history?.pageSize && (!!history.beforeTurnId || !!history.targetItemId);

      const snapshot = await coreRun(this, (s) =>
        s.snapshot(threadId, paging ? "" : mirrorCursor, includeCursor, history),
      );

      if (snapshot.thread.owner_user_id !== this[coreState].options.userId) throw new NotFound("thread not found");
      // A thread moved here from a linked computer shows its history there first (stage 8).
      const moved = snapshot.selection ? undefined : await this.movedHistory(threadId);
      const goal = await coreGoals(this, (s) => s.latest(threadId)).then((goal) => goal && toUiGoal(goal));

      const value = create(ui.ThreadSnapshotSchema, {
        cursor: snapshot.cursor,
        historyVersion: snapshot.historyVersion,
        historyBeforeTurnId: snapshot.window?.before ?? "",
        historyHasMore: snapshot.window?.hasMore ?? false,
        historyReset: snapshot.window?.reset ?? false,
        thread: { ...coreUiThread(this, snapshot.thread), lastUserTurnChoices: snapshot.lastUserTurnChoices },
        turns: [...(moved?.turns ?? []), ...snapshot.turns.map(toUiTurn)],
        items: [...(moved?.items ?? []), ...snapshot.items],
        interactions: snapshot.interactions,
        secrets: await coreRun(this, (s) => s.threadSecrets(this[coreState].options.userId, threadId)),
        notices: [...(moved?.notices ?? []), ...snapshot.notices],
        schedules: (
          await coreBus(this, (s) =>
            s.schedulesFor({ ownerUserId: this[coreState].options.userId, threadId, includeFinished: false }),
          )
        ).map(toUiSchedule),
        steers: [...(moved?.steers ?? []), ...(await coreSteers(this, (s) => s.ofThread(threadId))).map(toUiSteer)],
        busDeliveries: [
          ...(moved?.busDeliveries ?? []),
          ...(await coreBus(this, (s) => s.deliveries({ sourceThreadId: threadId }))).map(toUiDelivery),
        ],
        ...(goal
          ? { goal }
          : moved?.goal && ["achieved", "cancelled"].includes(moved.goal.status) && { goal: moved.goal }),
        lastSeq: snapshot.lastSeq,
      });

      const selection = snapshot.selection;
      const itemIds = new Set(value.items.map((item) => item.item?.itemId));
      const turnIds = new Set(value.turns.map((turn) => turn.id));
      const noticeSeqs = new Set(value.notices.map((notice) => notice.seq));
      yield create(ui.ThreadUpdateSchema, {
        change: selection
          ? {
              case: "delta",
              value: {
                baseCursor: mirrorCursor,
                snapshot: value,
                removedItemIds: selection.itemIds.filter((id) => !itemIds.has(id)),
                removedTurnIds: selection.turnIds.filter((id) => !turnIds.has(id)),
                removedNoticeSeqs: selection.noticeSeqs.map(BigInt).filter((seq) => !noticeSeqs.has(seq)),
              },
            }
          : { case: "snapshot", value: snapshot.window ? value : threadHistory(value, history) },
      });

      for await (const update of subscription.updates) {
        if (update.change.case === "event" && update.change.value.seq <= snapshot.lastSeq) continue;

        if (update.change.case === "thread") {
          const lastUserTurnChoices = await coreRun(this, (s) =>
            s.composerTurnChoices(threadId, this[coreState].options.userId),
          );

          yield create(ui.ThreadUpdateSchema, {
            change: { case: "thread", value: { ...update.change.value, lastUserTurnChoices } },
          });
          continue;
        }

        yield update;
      }
    } finally {
      signal.removeEventListener("abort", close);
      subscription.close();
    }
  },

  async *watchOverview(
    this: GatewayCore,
    signal: AbortSignal,
    includeSnapshot = false,
    headIds: readonly string[] = [],
    watchMemoryHabits = false,
  ): AsyncGenerator<ui.OverviewUpdate> {
    const subscription = this.hub.subscribeOverview();

    const stopHeads = followOverviewHeads(
      this,
      headIds,
      signal,
      (update) => subscription.updates.push(update, toBinary(ui.OverviewUpdateSchema, update).length),
      (cause) => subscription.updates.close(cause),
    );

    const detach = this.feeds.attach(watchMemoryHabits);

    const close = () => {
      subscription.updates.discard();
      subscription.close();
    };

    signal.addEventListener("abort", close, { once: true });

    if (signal.aborted) close();

    try {
      const departure = await this.departures.snapshot();

      if (signal.aborted) return;

      if (departure) yield create(ui.OverviewUpdateSchema, { change: { case: "gatewayDeparture", value: departure } });

      if (includeSnapshot) {
        const [overview, threads, settings] = await Promise.all([
          this.overview(),
          this.listThreads("", false, true),
          this.settings(),
        ]);

        if (signal.aborted) return;
        yield create(ui.OverviewUpdateSchema, {
          change: { case: "mobileSnapshot", value: { overview, threads, settings } },
        });

        if (signal.aborted) return;
        yield create(ui.OverviewUpdateSchema, { change: { case: "mobileRoutes", value: this.mobile.networkRoutes() } });
      }

      if (signal.aborted) return;
      yield create(ui.OverviewUpdateSchema, { change: { case: "feeds", value: { pushed: [...OWNER_FEEDS] } } });

      for await (const update of subscription.updates) {
        if (signal.aborted) return;

        if (update.change.case === "memoryHabitsChanged" && !watchMemoryHabits) continue;

        yield update;
      }
    } finally {
      stopHeads();
      signal.removeEventListener("abort", close);
      subscription.close();
      detach();
    }
  },
};
