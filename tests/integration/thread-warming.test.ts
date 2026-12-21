import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create, toBinary } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDirs } from "@canopy/testing";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { ThreadCache } from "@canopy/domain/thread-cache";
import { ThreadWarmer } from "@canopy/client-state/thread-warmer";
import { RetainedThreads } from "@canopy/client-state/retained-threads";
import { prependThreadPage } from "@canopy/domain/history-pages";
import { threadCacheCurrent, threadWarmSet, THREAD_WARM_LIMITS } from "@canopy/client-state/thread-warm-set";
import { sidebarThreads } from "@canopy/client-state/sidebar-threads";
import { threadSortModes } from "@canopy/domain/thread-order";
import { overviewThreadHeads } from "../../apps/gateway/src/core/overview-thread-heads.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { startTestGateway, eventually } from "./support/gateway.ts";
import { OverviewThreads } from "../../apps/mobile/src/state/overview-thread-store.ts";
import { MobileThreadWarmer } from "../../apps/mobile/src/state/mobile-thread-warmer.ts";
import { PersistentThreadCache } from "../../apps/mobile/src/storage/thread-cache.ts";
import { MobileThreadView } from "../../apps/mobile/src/storage/thread-view.ts";
import { DiskThreadStorage } from "./support/thread-cache.ts";
import { longThreadSnapshot } from "../../apps/web/src/lib/features/threads/dev/fixture.ts";

const directory = tempDirs();

describe.skipIf(!dockerAvailable)("background thread sequence reads", () => {
  let gateway: Awaited<ReturnType<typeof startTestGateway>>;
  let store: ComputerStore;
  let id: string;
  let base: ui.ThreadSnapshot;
  beforeAll(async () => {
    gateway = await startTestGateway();
    store = new ComputerStore(gateway.runtime, gateway.userId, gateway.secretsKey);
    const project = (await gateway.api.createProject({ name: "Warm threads" })).project!.id;

    const workspace = (
      await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/warming" })
    ).workspace!.id;

    id = (
      await gateway.api.createThread({
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        title: "Before",
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!.id;
    base = applyThreadUpdate(undefined, (await warm())[0]!);
  }, 20_000);
  afterAll(async () => {
    await gateway?.close();
  });

  test("overview multiplexes owner-scoped heads and detects changes without a thread watch", async () => {
    const foreign = crypto.randomUUID();
    await store.query("INSERT INTO users(id,email,display_name,role) VALUES($1::uuid,$2,'Other owner','user')", [
      foreign,
      `${foreign}@example.test`,
    ]);
    const hidden = crypto.randomUUID();
    await store.query(
      `INSERT INTO threads(id,root_thread_id,owner_user_id,project_id,kind,runtime,provider,worker_id,workspace_id,cwd,status)
        SELECT $1::uuid,$1::uuid,$2::uuid,project_id,'main',runtime,provider,worker_id,workspace_id,cwd,'idle'
        FROM threads WHERE id=$3::uuid`,
      [hidden, foreign, id],
    );
    const abort = new AbortController();
    const seen: bigint[] = [];

    try {
      for await (const update of gateway.api.watchOverview(
        { threadHeadIds: [id, hidden] },
        { signal: abort.signal, timeoutMs: 7000 },
      )) {
        if (update.change.case !== "threadHeads") continue;
        expect(update.change.value.heads.map((head) => head.threadId)).toEqual([id]);
        const head = update.change.value.heads[0]!;
        expect(head.epoch).toBe(base.syncCursor!.epoch);
        seen.push(head.appliedSeq);

        if (seen.length === 2) break;

        // Seal any worker-ready edits before asking for another revision of the same header.
        for (const delta of await warm(base)) base = applyThreadUpdate(base, delta);
        await gateway.api.updateThread({ threadId: id, title: "Changed outside the thread" });
      }
    } finally {
      abort.abort();
    }

    expect(seen.length).toBe(2);
    expect(seen[1]!).toBeGreaterThan(seen[0]!);

    // The BFF's separate head stream applies the same owner scope and starts with the current heads.
    const heads = new AbortController();

    try {
      for await (const update of gateway.api.watchThreadHeads(
        { threadIds: [id, hidden] },
        { signal: heads.signal, timeoutMs: 7000 },
      )) {
        expect(update.heads.map((head) => [head.threadId, head.appliedSeq])).toEqual([[id, seen[1]!]]);
        break;
      }
    } finally {
      heads.abort();
    }
  }, 10_000);

  test("reopening and reconnecting resume only deltas from the cached sequence", async () => {
    const updates = await warm(base);
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.every((update) => update.change.case === "batch")).toBe(true);

    for (const update of updates) {
      expect(toBinary(ui.ThreadUpdateSchema, update).length).toBeLessThan(66 * 1024);
      base = applyThreadUpdate(base, update);
    }

    expect(base.thread?.title).toBe("Changed outside the thread");
    await gateway.api.updateThread({ threadId: id, title: "After reconnect" });

    for (const update of await warm(base)) {
      expect(update.change.case).toBe("batch");
      base = applyThreadUpdate(base, update);
    }

    expect(base.thread?.title).toBe("After reconnect");
  });

  test("a distant cache gets only the latest bounded tail with older history pageable", async () => {
    await store.query(
      `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
      SELECT $1::uuid,'warm-' || n,'agentMessage','completed',jsonb_build_object('itemId','warm-' || n,'agentMessage',jsonb_build_object('text','message ' || n)),n,n
      FROM generate_series(1,2000) n`,
      [id],
    );
    const updates = await warm(base);
    expect(updates.length).toBe(1);
    expect(updates[0]!.change.case).toBe("snapshot");
    const tail = applyThreadUpdate(undefined, updates[0]!);
    expect(tail.items.length).toBeLessThanOrEqual(128);
    expect(tail.items.at(-1)?.item?.itemId).toBe("warm-2000");
    expect(tail.historyItemsHasMore).toBe(true);
    expect(tail.historyBeforeItemId).toBeTruthy();
    expect(toBinary(ui.ThreadSnapshotSchema, tail).length).toBeLessThan(600 * 1024);

    const phone = applyThreadUpdate(undefined, (await warm(base, 8))[0]!);
    expect(phone.items).toHaveLength(48);
    expect(phone.items[0]?.item?.itemId).toBe("warm-1953");
    expect(phone.items.at(-1)?.item?.itemId).toBe("warm-2000");
    expect(phone.historyItemsHasMore).toBe(true);
    expect(phone.historyBeforeItemId).toBe("warm-1953");
  });

  test("recent warming follows replies and filters across created and manual sidebar order", async () => {
    const added: ui.Thread[] = [];

    for (const title of ["Warm order first", "Warm order reply", "Warm order newest"]) {
      const thread = (
        await gateway.api.createThread({
          projectId: base.thread!.projectId,
          workspaceId: base.thread!.workspaceId,
          provider: Provider.CODEX,
          title,
        })
      ).thread!;

      added.push(thread);
    }

    const [first, reply, newest] = added;
    await eventually(
      () => gateway.api.getThread({ threadId: reply!.id }),
      (r) => r.thread?.status === "idle",
    );
    await gateway.api.sendMessage({
      threadId: reply!.id,
      text: "A recent reply",
      clientRequestId: crypto.randomUUID(),
    });
    await eventually(
      () => gateway.api.getThread({ threadId: reply!.id }),
      (r) => !!r.thread?.lastReplyAt && r.thread.status === "idle",
    );
    await gateway.api.reorderThread({ threadId: first!.id, beforeThreadId: newest!.id });
    const threads = (await gateway.api.listThreads({})).threads;
    const settings = create(ui.SidebarSettingsSchema);
    const limits = { ...THREAD_WARM_LIMITS, recent: 1, count: 1 };
    const firstBySort = { custom: first!.id, created: newest!.id, activity: reply!.id };

    for (const mode of threadSortModes) {
      const roots = sidebarThreads(threads, settings, "Warm order", () => "", mode.value).roots;
      expect(roots[0]?.id).toBe(firstBySort[mode.value]);
      expect(
        threadWarmSet(
          threads,
          [],
          roots.map((thread) => thread.id),
          limits,
        ),
      ).toEqual([reply!.id]);
    }

    const roots = sidebarThreads(threads, settings, "Warm order first", () => "", "custom").roots;
    expect(
      threadWarmSet(
        threads,
        [],
        roots.map((thread) => thread.id),
        limits,
      ),
    ).toEqual([first!.id]);
    expect(
      threadWarmSet(
        threads,
        [newest!.id],
        roots.map((thread) => thread.id),
        { ...limits, count: 3 },
      ),
    ).toEqual([first!.id, reply!.id, newest!.id]);
  });

  test("the bounded warmer coalesces heads into a current memory tail and yields to the visible thread", async () => {
    const cache = new ThreadCache({ count: 2, bytes: 1024 * 1024 });
    const kinds: string[] = [];

    const warmer = new ThreadWarmer(
      { peek: (key) => cache.peek(key), load: async (key) => cache.get(key), save: (snapshot) => cache.set(snapshot) },
      async function* (key, cursor, signal) {
        for await (const update of gateway.api.watchThread(
          { threadId: key, sequence: true, background: true, syncCursor: cursor },
          { signal },
        )) {
          kinds.push(update.change.case ?? "");
          yield update;
        }
      },
      { ...THREAD_WARM_LIMITS, intervalMs: 20, requested: () => {} },
    );

    try {
      warmer.select([id]);
      const initial = await overviewThreadHeads(gateway.core, [id]);
      warmer.heads(initial.heads);
      warmer.enable(true);
      await eventually(
        async () => cache.peek(id),
        (snapshot) => !!snapshot?.syncCursor,
      );
      expect(cache.peek(id)?.items.length).toBeLessThanOrEqual(128);
      expect(cache.usage.bytes).toBeLessThanOrEqual(cache.limits.bytes);
      expect(warmer.requests).toBe(1);
      warmer.activate(id);
      kinds.length = 0;
      await gateway.api.updateThread({ threadId: id, title: "Ready in the background" });
      const next = await overviewThreadHeads(gateway.core, [id]);
      warmer.heads(next.heads);
      warmer.heads(next.heads);
      expect(warmer.requests).toBe(1);
      warmer.activate("");
      expect(
        await eventually(
          async () => cache.peek(id)?.thread?.title,
          (title) => title === "Ready in the background",
        ),
      ).toBe("Ready in the background");
      expect(kinds.every((kind) => kind === "batch")).toBe(true);
      expect(warmer.requests).toBe(2);
      expect(threadCacheCurrent(cache.peek(id), next.heads[0])).toBe(true);
    } finally {
      warmer.close();
    }
  });

  test("a mobile restart warms only deltas from its durable checkpoint and pauses without losing progress", async () => {
    const disk = new DiskThreadStorage(directory("canopy-warm-mobile-"));
    const original = new PersistentThreadCache(disk);
    let checkpoint: ui.ThreadSnapshot | undefined;

    for (const update of await warm()) checkpoint = applyThreadUpdate(checkpoint, update);
    await original.save(checkpoint!);
    const restarted = new PersistentThreadCache(disk);
    expect(restarted.peek(id)).toBeUndefined();
    await gateway.api.updateThread({ threadId: id, title: "While the phone was away" });
    const heads = await overviewThreadHeads(gateway.core, [id]);
    const kinds: string[] = [];

    const warmer = new ThreadWarmer(restarted, async function* (key, syncCursor, signal) {
      for await (const update of gateway.api.watchThread(
        { threadId: key, syncCursor, sequence: true, background: true },
        { signal },
      )) {
        kinds.push(update.change.case ?? "");
        yield update;
      }
    });

    try {
      warmer.select([id]);
      warmer.heads(heads.heads);
      expect(warmer.requests).toBe(0);
      warmer.enable(true);
      await eventually(async () => threadCacheCurrent(restarted.peek(id), heads.heads[0]), Boolean);
      warmer.enable(false);
      expect(kinds.length).toBeGreaterThan(0);
      expect(kinds.every((kind) => kind === "batch")).toBe(true);
      expect(restarted.usage.bytes).toBeLessThanOrEqual(24 * 1024 * 1024);
      await restarted.load(id);
      const diskOnly = new PersistentThreadCache(disk);
      expect((await diskOnly.load(id))?.thread?.title).toBe("While the phone was away");
      await diskOnly.close();
    } finally {
      warmer.close();
      await restarted.close();
      await original.close();
    }
  });

  test("a mobile reader preempts an in-flight peer delta and resumes from the untouched disk checkpoint", async () => {
    const disk = new DiskThreadStorage(directory("canopy-warm-reader-"));
    const stored = new PersistentThreadCache(disk);
    let checkpoint: ui.ThreadSnapshot | undefined;

    for (const update of await warm()) checkpoint = applyThreadUpdate(checkpoint, update);
    await stored.save(checkpoint!);
    const cache = new PersistentThreadCache(disk);
    const original = checkpoint!.syncCursor!;
    const open = crypto.randomUUID();

    const reader = new MobileThreadView(
      create(ui.ThreadSnapshotSchema, {
        thread: { id: open, status: "idle" },
        syncCursor: { threadId: open, epoch: "visible", appliedSeq: 5n },
      }),
    );

    const store = new OverviewThreads();
    store.update(() => [
      reader.snapshot!.thread!,
      checkpoint!.thread!,
      create(ui.ThreadSchema, { id: crypto.randomUUID(), status: "archived" }),
      create(ui.ThreadSchema, { id: crypto.randomUUID(), status: "running" }),
    ]);
    const visible = reader.snapshot!.syncCursor!;
    const targets: string[] = [];
    const calls: [string, bigint | undefined][] = [];
    const received = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<void>();

    const warmer = new MobileThreadWarmer(
      cache,
      async function* (threadId, syncCursor, signal) {
        calls.push([threadId, syncCursor?.appliedSeq]);

        for await (const update of gateway.api.watchThread(
          { threadId, syncCursor, sequence: true, background: true, pageSize: 8 },
          { signal },
        )) {
          if (calls.length === 1) {
            received.resolve(signal);
            await release.promise;
          }

          yield update;
        }
      },
      (task) => {
        const handle = setTimeout(task, 0);

        return () => clearTimeout(handle);
      },
      () => {},
      { quietMs: 1, intervalMs: 10 },
    );

    const stop = warmer.route(open, [], store, (ids) => targets.push(ids));
    const leave = warmer.reading(open, reader);

    try {
      warmer.allow(true);
      warmer.heads([{ ...visible, appliedSeq: 6n }]);
      expect(warmer.enabled).toBe(false);
      reader.apply({ ...reader.snapshot!, syncCursor: { ...visible, appliedSeq: 6n } });
      const current = reader.snapshot!;
      warmer.heads([current.syncCursor!]);
      expect(
        await eventually(
          async () => targets.at(-1),
          (ids) => ids !== open,
        ),
      ).toBe(`${open},${id}`);
      await gateway.api.updateThread({ threadId: id, title: "Peer updated while reading" });
      const { heads } = await overviewThreadHeads(gateway.core, [id]);
      warmer.heads([current.syncCursor!, ...heads]);
      const signal = await received.promise;
      warmer.touchStart();
      expect(signal.aborted).toBe(true);
      expect(warmer.enabled).toBe(false);
      release.resolve();
      warmer.heads([current.syncCursor!, ...heads]);
      warmer.touchEnd();
      expect(
        await eventually(
          async () => cache.peek(id)?.thread?.title,
          (title) => title === "Peer updated while reading",
        ),
      ).toBe("Peer updated while reading");
      expect(calls).toEqual([
        [id, original.appliedSeq],
        [id, original.appliedSeq],
      ]);
      expect(reader.snapshot).toBe(current);
      // A foreground disk read joins behind the atomic peer write.
      await cache.load(open);
      expect((await new PersistentThreadCache(disk).load(id))?.syncCursor).toEqual(heads[0]);
    } finally {
      release.resolve();
      leave();
      stop?.();
      warmer.close();
      await cache.close();
    }
  });

  test.each(["web", "mobile"])(
    "%s keeps loaded pages when a thread moves more than a warm can replay",
    async (platform) => {
      const thread = (await gateway.api.getThread({ threadId: id })).thread!;

      const far = (
        await gateway.api.createThread({
          projectId: thread.projectId,
          workspaceId: thread.workspaceId,
          provider: Provider.CODEX,
          title: "Far ahead",
          clientRequestId: crypto.randomUUID(),
        })
      ).thread!.id;

      const insert = (from: number, to: number) =>
        store.query(
          `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
        SELECT $1::uuid,'far-' || n,'agentMessage','completed',jsonb_build_object('itemId','far-' || n,'agentMessage',jsonb_build_object('text','message ' || n)),n,n
        FROM generate_series($2::int,$3::int) n`,
          [far, from, to],
        );

      await insert(1, 300);
      let opened: ui.ThreadSnapshot | undefined;

      for await (const update of gateway.api.watchThread(
        { threadId: far, sequence: true, background: true },
        { timeoutMs: 5000 },
      ))
        opened = applyThreadUpdate(opened, update);

      for await (const update of gateway.api.watchThread(
        {
          threadId: far,
          sequence: true,
          pageSize: 24,
          beforeItemId: opened!.historyBeforeItemId,
          beforeTurnId: opened!.historyBeforeTurnId,
          historyVersion: opened!.historyVersion,
        },
        { timeoutMs: 5000 },
      ))
        if (update.change.case === "snapshot") opened = prependThreadPage(opened!, update.change.value);

      const loaded = opened!.items.map((entry) => entry.item?.itemId);
      expect(loaded.length).toBeGreaterThan(128);
      const mobile = new PersistentThreadCache(new DiskThreadStorage(directory("canopy-warm-retained-mobile-")));
      const memory = platform === "mobile" ? mobile.open(far) : new MobileThreadView(undefined);
      memory.apply(opened!);
      const cursor = memory.snapshot?.syncCursor;
      const boundary = memory.snapshot?.historyBeforeItemId;
      const cache = new ThreadCache({ count: 2, bytes: 16 * 1024 * 1024 });

      const retained =
        platform === "mobile"
          ? mobile.views
          : new RetainedThreads<typeof memory>({
              count: 2,
              bytes: 16 * 1024 * 1024,
              idle: (task) => (task(), () => {}),
              settled: (snapshot, bytes) => cache.set(snapshot, bytes),
            });

      retained.open(far, () => memory);
      memory.groupChoices.choose("older-tools", true);
      memory.foldChoices.set(
        "older-turn",
        new Map([[0, { open: true, state: { live: false, answered: true, answerSeq: 1n } }]]),
      );
      await insert(301, 600);
      const replaced: boolean[] = [];

      const warming =
        platform === "mobile"
          ? mobile.warming
          : ({
              peek: (key) => retained.snapshot(key) ?? cache.peek(key),
              load: async (key) => retained.snapshot(key) ?? cache.get(key),
              save: (snapshot, fresh) => {
                if (!retained.refresh(snapshot, fresh)) cache.set(snapshot);
              },
            } satisfies ConstructorParameters<typeof ThreadWarmer>[0]);

      const warmer = new ThreadWarmer(
        {
          ...warming,
          save: (snapshot, fresh) => {
            replaced.push(fresh);

            return warming.save(snapshot, fresh);
          },
        },
        async function* (key, cursor, signal) {
          yield* gateway.api.watchThread(
            { threadId: key, sequence: true, background: true, syncCursor: cursor },
            { signal },
          );
        },
        { ...THREAD_WARM_LIMITS, intervalMs: 20, requested: () => {} },
      );

      try {
        warmer.select([far]);
        const heads = await overviewThreadHeads(gateway.core, [far]);
        warmer.heads(heads.heads);
        warmer.enable(true);
        await eventually(async () => threadCacheCurrent(warming.peek(far), heads.heads[0]), Boolean);
        expect(replaced).toEqual([true]);
        // The gateway sent a fresh window: the kept thread neither lost its pages nor jumped its cursor.
        expect(memory.snapshot?.items.map((entry) => entry.item?.itemId)).toEqual(loaded);
        expect(memory.snapshot?.syncCursor).toBe(cursor);
        expect(memory.snapshot?.historyBeforeItemId).toBe(boundary);
        expect(retained.snapshot(far)).toBeUndefined();

        if (platform === "mobile") {
          expect(await mobile.load(far)).toBe(memory.snapshot);
          expect(mobile.open(far)).toBe(memory);
        }

        expect(memory.groupChoices.open("older-tools", false, false)).toBe(true);
        expect(memory.foldChoices.get("older-turn")?.get(0)?.open).toBe(true);
      } finally {
        warmer.close();
      }

      // Opening it resumes its own cursor: only the records it missed, its loaded pages kept.
      const leave = retained.show(far);
      const abort = new AbortController();
      const kinds = new Set<string>();
      let resumed = memory.snapshot!;

      try {
        for await (const update of gateway.api.watchThread(
          { threadId: far, sequence: true, syncCursor: resumed.syncCursor },
          { signal: abort.signal },
        )) {
          kinds.add(update.change.case ?? "");
          resumed = applyThreadUpdate(resumed, update);

          if (update.change.case === "batch" && update.change.value.caughtUp) abort.abort();
        }
      } catch (error) {
        if (!abort.signal.aborted) throw error;
      }

      memory.apply(resumed);
      leave();
      expect(kinds.has("snapshot")).toBe(false);
      const ids = resumed.items.map((entry) => entry.item?.itemId);
      expect(ids.slice(0, loaded.length)).toEqual(loaded);
      expect(ids.at(-1)).toBe("far-600");
      expect(retained.snapshot(far)).toBe(resumed);
      await mobile.close();
    },
    20_000,
  );

  async function warm(snapshot?: ui.ThreadSnapshot, pageSize = 0) {
    const updates: ui.ThreadUpdate[] = [];

    for await (const update of gateway.api.watchThread(
      { threadId: id, sequence: true, background: true, syncCursor: snapshot?.syncCursor, pageSize },
      { timeoutMs: 5000 },
    ))
      updates.push(update);

    return updates;
  }
});

describe("background warming of a loaded thread", () => {
  test("keeps the older pages a reader already loaded", async () => {
    const loaded = longThreadSnapshot({ turns: 60 });
    const threadId = loaded.thread!.id;
    loaded.syncCursor = create(ui.ThreadSyncCursorSchema, { threadId, epoch: "epoch", appliedSeq: 40n });
    const cache = new ThreadCache({ count: 2, bytes: 16 * 1024 * 1024 });
    cache.set(loaded);

    const warmer = new ThreadWarmer(
      { peek: (key) => cache.peek(key), load: async (key) => cache.get(key), save: (snapshot) => cache.set(snapshot) },
      async function* () {
        yield create(ui.ThreadUpdateSchema, {
          change: {
            case: "batch",
            value: {
              threadId,
              epoch: "epoch",
              baseSeq: 40n,
              appliedSeq: 41n,
              headSeq: 41n,
              caughtUp: true,
              records: [
                {
                  seq: 41n,
                  key: `thread:${threadId}`,
                  value: { case: "thread", value: { ...loaded.thread!, title: "Renamed in the background" } },
                },
              ],
            },
          },
        });
      },
      { ...THREAD_WARM_LIMITS, intervalMs: 20, requested: () => {} },
    );

    try {
      warmer.select([threadId]);
      warmer.heads([create(ui.ThreadSyncCursorSchema, { threadId, epoch: "epoch", appliedSeq: 41n })]);
      warmer.enable(true);

      const warmed = await eventually(
        async () => cache.peek(threadId),
        (snapshot) => snapshot?.syncCursor?.appliedSeq === 41n,
      );

      expect(loaded.items.length).toBeGreaterThan(128);
      expect(warmed?.items.map((entry) => entry.item?.itemId)).toEqual(loaded.items.map((entry) => entry.item?.itemId));
      expect(warmed?.thread?.title).toBe("Renamed in the background");
      expect(warmed?.historyItemsHasMore).toBe(false);
    } finally {
      warmer.close();
    }
  });
});
