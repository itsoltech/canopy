import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create, toBinary } from "@bufbuild/protobuf";
import { Provider, TurnOrigin, TurnOutcome, ui } from "@canopy/contracts";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import { dockerAvailable } from "@canopy/db/testing";
import { tempDirs } from "@canopy/testing";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { PersistentThreadCache, clearPairingCache } from "../../apps/mobile/src/storage/thread-cache.ts";
import { routedMobileClient } from "../../apps/mobile/src/api/routes.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { encryptSecret, SECRETS_KEY_ID } from "@canopy/db/secrets";
import { nodePinnedTransport } from "./support/phone.ts";
import { DiskThreadStorage } from "./support/thread-cache.ts";
import { startTestGateway, eventually, type TestGateway } from "./support/gateway.ts";

const directory = tempDirs();

describe("durable bounded thread snapshots", () => {
  const snapshot = (id: string, title = id) =>
    create(ui.ThreadSnapshotSchema, {
      thread: { id, title },
      cursor: `${crypto.randomUUID()}:1`,
    });

  test("disk restart retains the checkpoint, durable LRU evicts, and corrupt entries fall back", async () => {
    const storage = new DiskThreadStorage(directory("canopy-cache-lru-"));
    const limits = { count: 2, bytes: 4096, entry: 2048 };
    let cache = new PersistentThreadCache(storage, limits);
    const first = snapshot("first");
    await cache.save(first);
    await cache.save(snapshot("second"));
    cache = new PersistentThreadCache(storage, limits);
    expect(await cache.load("first")).toEqual(first);
    await cache.save(snapshot("third"));
    cache = new PersistentThreadCache(storage, limits);
    expect(await cache.load("second")).toBeUndefined();
    expect(await cache.load("first")).toEqual(first);
    const entry = (await storage.list()).find((file) => file.id === "third")!;
    await storage.remove(entry.name);
    await storage.write("third", new Uint8Array([255, 255]));
    expect(await cache.load("third")).toBeUndefined();
    await cache.save(snapshot("oversized", "x".repeat(5000)));
    expect((await storage.list()).some((file) => file.id === "oversized")).toBe(false);
    const byteCache = new PersistentThreadCache(storage, { ...limits, bytes: 1800 });
    await byteCache.save(snapshot("large-a", "a".repeat(1000)));
    await byteCache.save(snapshot("large-b", "b".repeat(1000)));
    expect((await storage.list()).reduce((sum, file) => sum + file.bytes, 0)).toBeLessThanOrEqual(1800);
    expect(await new PersistentThreadCache(storage).load("large-a")).toBeUndefined();
  });

  test("a mobile restart sees the exact paged history and cursor after editing rows inside cached blocks", async () => {
    const writes: Uint8Array[] = [];

    class RecordingStorage extends DiskThreadStorage {
      override async write(id: string, bytes: Uint8Array) {
        writes.push(bytes);
        await super.write(id, bytes);
      }
    }

    const storage = new RecordingStorage(directory("canopy-cache-checkpoint-"));
    const cache = new PersistentThreadCache(storage);
    const id = "stream";

    const base = create(ui.ThreadSnapshotSchema, {
      thread: { id },
      turns: [{ id: "a" }, { id: "b", status: "running" }],
      items: Array.from({ length: 19 }, (_, i) => ({
        turnId: i < 10 ? "a" : "b",
        item: { itemId: String(i), content: { case: "agentMessage" as const, value: { text: "a".repeat(16 * 1024) } } },
        firstSeq: BigInt(i + 1),
      })),
      cursor: "range:test:19",
      syncCursor: { threadId: id, epoch: "test", appliedSeq: 19n },
      historyItemsHasMore: true,
      historyBeforeItemId: "0",
    });

    const first = cache.checkpoint(base);

    const latest = applyThreadUpdate(
      base,
      create(ui.ThreadUpdateSchema, {
        change: {
          case: "batch",
          value: {
            threadId: id,
            epoch: "test",
            baseSeq: 19n,
            appliedSeq: 21n,
            headSeq: 21n,
            caughtUp: true,
            records: [
              {
                seq: 20n,
                key: "item:12",
                value: {
                  case: "item",
                  value: {
                    turnId: "b",
                    firstSeq: 13n,
                    item: { itemId: "12", content: { case: "agentMessage", value: { text: "Updated" } } },
                  },
                },
              },
              { seq: 21n, key: "turn:b", value: { case: "turn", value: { id: "b", status: "completed" } } },
            ],
          },
        },
      }),
    );

    // A busy stream can request new saves before the first encoding slice completes.
    const intermediate = cache.checkpoint({ ...base, historyHasMore: true });
    await Promise.all([first, intermediate, cache.checkpoint(latest)]);
    expect(writes).toHaveLength(2);
    expect(Buffer.compare(writes[0]!, toBinary(ui.ThreadSnapshotSchema, base))).toBe(0);

    const [entry] = await storage.list();
    expect(Buffer.compare(await storage.read(entry!.name), toBinary(ui.ThreadSnapshotSchema, latest))).toBe(0);
    const restored = await new PersistentThreadCache(storage).load(id);
    expect(restored?.items.map((entry) => entry.item?.itemId)).toEqual(Array.from({ length: 19 }, (_, i) => String(i)));
    expect(restored?.syncCursor?.appliedSeq).toBe(21n);
    expect(restored?.historyBeforeItemId).toBe("0");
    expect(restored?.turns[1]?.status).toBe("completed");
    expect(restored?.items[12]?.item?.content).toMatchObject({ case: "agentMessage", value: { text: "Updated" } });

    // A reset must fence a queued checkpoint as well as an in-progress disk write.
    const queued = cache.checkpoint({ ...latest, items: latest.items.slice(1) });
    await cache.remove(id);
    await queued;
    expect(await new PersistentThreadCache(storage).load(id)).toBeUndefined();
  });

  test("unpair fences in-flight and late writes before clearing disk and memory", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    class SlowStorage extends DiskThreadStorage {
      override async write(id: string, bytes: Uint8Array) {
        entered.resolve();
        await release.promise;
        await super.write(id, bytes);
      }
    }

    const storage = new SlowStorage(directory("canopy-cache-unpair-"));
    const cache = new PersistentThreadCache(storage);
    const state = snapshot("thread");
    const saving = cache.save(state);
    await entered.promise;
    const clearing = clearPairingCache(cache, () => Promise.resolve());
    expect(cache.peek("thread")).toBeUndefined();
    release.resolve();
    await saving;
    expect(await clearing).toBe(true);
    await cache.save(state);
    expect(await cache.load("thread")).toBeUndefined();
    expect(await storage.list()).toHaveLength(0);
  });

  test("mobile view retention bounds count and refreshed bytes while protecting the open screen", async () => {
    const storage = new DiskThreadStorage(directory("canopy-cache-views-"));
    const cache = new PersistentThreadCache(storage);
    const visible = cache.open("visible");
    const base = snapshot("visible");
    visible.apply(base);
    await cache.save(base);
    const leave = cache.views.show("visible");

    for (let index = 0; index < 13; index++) {
      const id = `view-${index}`;
      cache.open(id).apply(snapshot(id));
      cache.views.show(id)();
    }

    await eventually(
      async () => cache.views.usage.count,
      (count) => count === 12,
    );
    expect(cache.views.peek("visible")).toBe(visible);
    expect(cache.views.peek("view-0")).toBeUndefined();

    // A refreshed off-screen view can grow beyond the entire retention budget.
    await cache.warming.save(snapshot("view-12", "x".repeat(13 * 1024 * 1024)), false);
    await eventually(
      async () => cache.views.peek("view-12"),
      (view) => view === undefined,
    );
    expect(cache.views.usage.bytes).toBeLessThanOrEqual(cache.views.options.bytes);
    expect(cache.views.peek("visible")).toBe(visible);

    // Paging can grow the loaded window without advancing the live checkpoint.
    const older = create(ui.TimelineItemSchema, {
      item: { itemId: "older", content: { case: "agentMessage", value: { text: "x".repeat(13 * 1024 * 1024) } } },
    });

    const expanded = { ...base, items: [older] };
    visible.apply(expanded);
    expect(cache.views.peek("visible")).toBe(visible);
    leave();
    await eventually(
      async () => cache.views.usage.count,
      (count) => count === 0,
    );
    // The retained view is gone; this cache read waits for its queued disk write.
    expect((await cache.load("visible"))?.cursor).toBe(base.cursor);
    const file = (await storage.list()).find((entry) => entry.id === "visible");
    const expected = toBinary(ui.ThreadSnapshotSchema, expanded);
    expect(file?.bytes).toBe(expected.byteLength);
    expect(Buffer.compare(await storage.read(file!.name), expected)).toBe(0);
    cache.open("after").apply(snapshot("after"));
    await cache.close();
    expect(cache.views.usage.count).toBe(0);
    expect(await cache.load("after")).toBeUndefined();
  });

  test("a peer skips a large disk history and yields a pending decode to the newly opened reader", async () => {
    const reads: string[] = [];

    class ObservedDisk extends DiskThreadStorage {
      override read(name: string) {
        reads.push(name);

        return super.read(name);
      }
    }

    const disk = new ObservedDisk(directory("canopy-cache-peer-load-"));
    const initial = new PersistentThreadCache(disk);
    await initial.save(snapshot("large", "x".repeat(150 * 1024)));
    const base = snapshot("peer");
    await initial.save(base);
    const cache = new PersistentThreadCache(disk);
    const controller = new AbortController();
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    expect(await cache.loadPeer("large", controller.signal, async () => {})).toBeNull();
    expect(reads).toEqual([]);

    const oversized = create(ui.ThreadSnapshotSchema, {
      thread: { id: "peer" },
      cursor: "range:test:18",
      items: Array.from({ length: 18 }, () => ({
        item: { content: { case: "agentMessage" as const, value: { text: "x".repeat(8192) } } },
      })),
    });

    await cache.savePeer(oversized, false, controller.signal, async () => {});
    expect(cache.peek("peer")).toBeUndefined();
    expect((await new PersistentThreadCache(disk).load("peer"))?.cursor).toBe(base.cursor);

    const loading = cache.loadPeer("peer", controller.signal, () => {
      ready.resolve();

      return release.promise;
    });

    try {
      await ready.promise;
      controller.abort();
      const foreground = snapshot("peer", "Newer foreground revision");
      await cache.save(foreground);
      release.resolve();
      await loading;
      expect(cache.peek("peer")).toBe(foreground);
      expect((await new PersistentThreadCache(disk).load("peer"))?.cursor).toBe(foreground.cursor);
    } finally {
      release.resolve();
      await loading;
      await cache.close();
    }
  });

  test("a queued peer write yields to navigation and cannot suppress a later foreground save", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const written: string[] = [];

    class BusyDisk extends DiskThreadStorage {
      override async write(id: string, bytes: Uint8Array) {
        if (id === "busy") {
          entered.resolve();
          await release.promise;
        }

        await super.write(id, bytes);
        written.push(id);
      }
    }

    const disk = new BusyDisk(directory("canopy-cache-peer-"));
    const cache = new PersistentThreadCache(disk);
    const saving = cache.save(snapshot("busy"));
    const controller = new AbortController();
    const peer = snapshot("peer");
    const queued = cache.savePeer(peer, false, controller.signal, async () => {});

    try {
      await entered.promise;
      expect(cache.peek("peer")).toBe(peer);
      controller.abort();
      release.resolve();
      await queued;
      expect(written).toEqual(["busy"]);
      await cache.checkpoint(peer);
      expect((await new PersistentThreadCache(disk).load("peer"))?.cursor).toBe(peer.cursor);
    } finally {
      release.resolve();
      await Promise.all([saving, queued]);
      await cache.close();
    }
  });

  test("a delayed leave accounts a retained reader without overwriting the warmer's fresh window", async () => {
    const cache = new PersistentThreadCache(new DiskThreadStorage(directory("canopy-cache-views-idle-")));
    const loaded = snapshot("reader", "Loaded older pages");
    const fresh = snapshot("reader", "Fresh warm window");
    const view = cache.open("reader");
    view.apply(loaded);
    cache.views.show("reader")();
    await cache.warming.save(fresh, true);
    await eventually(
      async () => cache.views.usage.bytes,
      (bytes) => bytes > 0,
    );
    expect(cache.peek("reader")).toBe(loaded);
    expect(await cache.load("reader")).toBe(loaded);
    expect(cache.warming.peek("reader")).toBe(fresh);
    expect(await cache.warming.load("reader")).toBe(fresh);
    await cache.close();
  });

  test("deletion detaches an open reader and blocks stale background saves after leaving it", async () => {
    const storage = new DiskThreadStorage(directory("canopy-cache-deleted-reader-"));
    const idle: Array<() => void> = [];

    const cache = new PersistentThreadCache(storage, undefined, (task) => {
      idle.push(task);

      return () => {};
    });

    const saved = snapshot("research");
    await cache.save(saved);
    await cache.save(snapshot("other"));
    const view = cache.open("research");
    const leave = cache.views.show("research");
    const stale = snapshot("research", "New turn");
    view.apply(stale);
    await cache.reconcile({ ...saved.thread!, deletedAt: timestampFromMs(1000) });
    expect(cache.peek("research")).toBeUndefined();
    leave();

    for (const settle of idle) settle();
    await cache.checkpoint(stale);
    await cache.warming.save(stale, false);
    await cache.save(stale);
    expect(await cache.load("research")).toBeUndefined();
    const restarted = new PersistentThreadCache(storage);
    expect(await restarted.load("research")).toBeUndefined();
    expect((await restarted.load("other"))?.thread?.id).toBe("other");
  });

  test("an unchanged revision retries a failed write and can be persisted again after eviction", async () => {
    class InterruptedStorage extends DiskThreadStorage {
      interrupted = true;

      override async write(id: string, bytes: Uint8Array) {
        if (this.interrupted) {
          this.interrupted = false;
          throw new Error("Interrupted disk write");
        }

        await super.write(id, bytes);
      }
    }

    const storage = new InterruptedStorage(directory("canopy-cache-retry-"));
    const cache = new PersistentThreadCache(storage, { count: 1, bytes: 4096, entry: 2048 });
    const state = snapshot("first");
    await expect(cache.save(state)).rejects.toThrow("Interrupted disk write");
    await Promise.all([cache.save(state), cache.save(state)]);
    expect(await new PersistentThreadCache(storage).load("first")).toEqual(state);
    await cache.save(snapshot("second"));
    expect(await new PersistentThreadCache(storage).load("first")).toBeUndefined();
    await cache.save(state);
    expect(await new PersistentThreadCache(storage).load("first")).toEqual(state);
    await cache.close();
    await cache.save(state);
    expect(await new PersistentThreadCache(storage).load("first")).toBeUndefined();
  });

  test("provider and recovery turn times survive live events, disk restart and authoritative upserts", async () => {
    const storage = new DiskThreadStorage(directory("canopy-cache-provider-turn-"));
    const startedAt = timestampFromMs(1_800_000_000_000);
    const completedAt = timestampFromMs(timestampMs(startedAt) + 120_000);

    for (const origin of [TurnOrigin.PROVIDER, TurnOrigin.RECOVERY]) {
      const id = `thread-${origin}`;
      const turnId = `turn-${origin}`;
      let state = snapshot(id);
      // An inherited turn may share a provider turn id; the live event belongs to the fork's own history.
      state.turns.push(
        create(ui.TurnSchema, { id: turnId, inherited: true, fromThreadId: "source", status: "completed" }),
      );

      const started = create(ui.ThreadUpdateSchema, {
        change: {
          case: "event",
          value: {
            seq: 1n,
            event: { turnId, occurredAt: startedAt, body: { case: "turnStarted", value: { origin } } },
          },
        },
      });

      state = applyThreadUpdate(state, started);
      state = applyThreadUpdate(state, started);
      await new PersistentThreadCache(storage).save(state);
      state = (await new PersistentThreadCache(storage).load(id))!;
      expect(state.turns).toHaveLength(2);
      const running = state.turns.find((turn) => !turn.inherited)!;
      expect(running.status).toBe("running");
      expect(running.startedAt).toEqual(startedAt);
      expect(running.trigger).toBe(origin === TurnOrigin.PROVIDER ? "provider" : "recovery");

      state = applyThreadUpdate(
        state,
        create(ui.ThreadUpdateSchema, {
          change: {
            case: "event",
            value: {
              seq: 2n,
              event: {
                turnId,
                occurredAt: completedAt,
                body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } },
              },
            },
          },
        }),
      );
      await new PersistentThreadCache(storage).save(state);
      state = (await new PersistentThreadCache(storage).load(id))!;
      const ended = state.turns.find((turn) => !turn.inherited)!;
      expect(ended.status).toBe("completed");
      expect(timestampMs(ended.completedAt!) - timestampMs(ended.startedAt!)).toBe(120_000);
      expect(state.turns.find((turn) => turn.inherited)?.completedAt).toBeUndefined();

      const stored = create(ui.TurnSchema, { ...ended, inputText: "Stored provider input" });
      state = applyThreadUpdate(state, create(ui.ThreadUpdateSchema, { change: { case: "turn", value: stored } }));
      expect(state.turns).toHaveLength(2);
      expect(state.turns.find((turn) => !turn.inherited)).toEqual(stored);
    }
  });
});

describe.skipIf(!dockerAvailable)("paired device cache and real gateway", () => {
  let gw: TestGateway;
  let network: NetworkAccess;
  let unmount: () => void;
  let store: ComputerStore;
  let id: string;

  beforeAll(async () => {
    gw = await startTestGateway();
    store = new ComputerStore(gw.runtime, gw.userId, gw.secretsKey);
    network = new NetworkAccess({ store, host: "127.0.0.1" });
    gw.core.network = network;
    unmount = mountMobileNetwork(gw.core, network);
    await network.start();
    await network.update(create(ui.UpdateNetworkAccessRequestSchema, { action: "set_enabled", enabled: true }));
    const project = (await gw.api.createProject({ name: "Cached mobile" })).project!.id;

    const workspace = (
      await gw.api.createWorkspace({ projectId: project, workerId: gw.workerId, rootPath: "/repo/cache" })
    ).workspace!.id;

    id = (
      await gw.api.createThread({
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!.id;
  }, 60_000);

  afterAll(async () => {
    unmount?.();
    await network?.close();
    await gw?.close();
  });

  test("persisted full and delta payloads exclude secrets, then revocation clears the cache", async () => {
    const routes = gw.core.mobile.networkRoutes();
    const transport = nodePinnedTransport();
    const invitation = await gw.api.createMobilePairing({});
    const pairing = routedMobileClient({ connection: routes, transport });

    const paired = await pairing.pairing.exchangeMobilePairing({
      code: invitation.code,
      name: "Cache test",
      platform: "android",
    });

    const client = routedMobileClient({ connection: routes, token: paired.deviceToken, transport });
    const storage = new DiskThreadStorage(directory("canopy-cache-device-"));
    let cache = new PersistentThreadCache(storage);

    async function open(cursor = "") {
      const abort = new AbortController();

      try {
        for await (const update of client.api.watchThread(
          { threadId: id, incremental: true, cursor },
          { signal: abort.signal, timeoutMs: 5000 },
        ))
          return update;
        throw new Error("No initial state");
      } finally {
        abort.abort();
      }
    }

    let state = applyThreadUpdate(undefined, await open());
    await cache.save(state);
    cache = new PersistentThreadCache(storage);
    state = (await cache.load(id))!;
    const secret = `synthetic-${crypto.randomUUID()}`;
    const request = crypto.randomUUID();
    const turn = crypto.randomUUID();
    await store.query(
      `INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq,completed_at)
      VALUES($1::uuid,$2::uuid,1,'completed','user',$3::uuid,'{}'::jsonb,1,1,now())`,
      [turn, id, gw.userId],
    );
    await store.query(
      `INSERT INTO thread_secrets(id,thread_id,turn_id,call_id,label,description,placeholder,name,status,ciphertext,key_id,expires_at,revision)
      VALUES($1::uuid,$2::uuid,$5::uuid,$1::uuid,'Private token','Test','','TOKEN','saved',$3,$4,now()+interval '1 hour',1)`,
      [request, id, encryptSecret(gw.secretsKey, secret), SECRETS_KEY_ID, turn],
    );
    const delta = await open(state.cursor);
    expect(delta.change.case).toBe("delta");
    const identity = await store.identity();

    const http2 = createClient(
      ui.GatewayService,
      createConnectTransport({
        baseUrl: network.origins()[0]!,
        httpVersion: "2",
        nodeOptions: { ca: identity.certificate, checkServerIdentity: () => undefined },
        interceptors: [
          (next) => (request) => {
            request.header.set("authorization", `Bearer ${paired.deviceToken}`);

            return next(request);
          },
        ],
      }),
    );

    const abort = new AbortController();

    try {
      for await (const update of http2.watchThread(
        { threadId: id, incremental: true, cursor: state.cursor },
        { signal: abort.signal, timeoutMs: 3000 },
      )) {
        expect(update.change.case).toBe("delta");
        break;
      }
    } finally {
      abort.abort();
    }

    state = applyThreadUpdate(state, delta);
    expect(state.secrets.some((entry) => entry.requestId === request)).toBe(true);
    expect(Buffer.from(toBinary(ui.ThreadUpdateSchema, delta)).includes(Buffer.from(secret))).toBe(false);
    const full = await open();
    expect(Buffer.from(toBinary(ui.ThreadUpdateSchema, full)).includes(Buffer.from(secret))).toBe(false);
    await cache.save(state);

    for (const file of await storage.list()) {
      const bytes = Buffer.from(await storage.read(file.name));
      expect(bytes.includes(Buffer.from(secret))).toBe(false);
      expect(bytes.includes(Buffer.from(paired.deviceToken))).toBe(false);
    }

    await gw.api.revokeMobileDevice({ id: paired.device!.id });
    let revoked = false;

    try {
      await open(state.cursor);
    } catch (error) {
      revoked = ConnectError.from(error).code === Code.Unauthenticated;
    }

    expect(revoked).toBe(true);
    expect(await clearPairingCache(cache, () => Promise.resolve())).toBe(true);
    await cache.save(state);
    expect(cache.peek(id)).toBeUndefined();
    expect(await new PersistentThreadCache(storage).load(id)).toBeUndefined();
    expect(await storage.list()).toHaveLength(0);
  });
});
