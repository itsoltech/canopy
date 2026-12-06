import { journalWindow } from "../../apps/worker/src/gateway-link/delivery.ts";
import { serveLink, WorkerHost } from "@canopy/worker/runtime";
/**
 * Durable transcript delivery: worker journal (SQLite) <-> gateway over the real gRPC link.
 * The gateway side is a fake store that persists by event_id and remembers cursors per journal_id.
 */
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { ItemDeltaField, type ThreadEvent } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { applyAck, journalHello, resendPending, type GatewayLink } from "@canopy/worker/gateway-link";
import { Journal } from "@canopy/worker/journal";
import { Effect, ManagedRuntime } from "effect";
import { connectWorker, startGateway, take } from "./helpers.ts";

const dir = tempDir("canopy-delivery-");

/** Gateway-side persistence: cursors per journal, event ids already stored. */
class FakeStore {
  readonly cursors = new Map<string, Map<string, bigint>>();
  readonly stored = new Map<string, ThreadEvent>();
  duplicates = 0;

  persist(journalId: string, event: ThreadEvent): void {
    if (this.stored.has(event.eventId)) this.duplicates++;
    else this.stored.set(event.eventId, event);
  }
  commit(journalId: string, threadId: string, seq: bigint): void {
    const cursors = this.cursors.get(journalId) ?? new Map<string, bigint>();
    cursors.set(threadId, seq);
    this.cursors.set(journalId, cursors);
  }
}

const delta = (chunk: string) => ({
  turnId: "turn-1",
  body: { case: "itemDelta" as const, value: { itemId: "m", field: ItemDeltaField.TEXT, chunk } },
});

async function connect(runtime: ManagedRuntime.ManagedRuntime<Journal, unknown>, url: string): Promise<GatewayLink> {
  const hello = await runtime.runPromise(journalHello());
  const link = await connectWorker(url, { hello: { workerId: "worker-1", ...hello } });
  await runtime.runPromise(resendPending(link));

  return link;
}

describe("durable delivery from the worker journal", () => {
  test("offline events are delivered, partial acks survive reconnect, resends are deduplicated", async () => {
    const store = new FakeStore();

    const gateway = await startGateway({
      link: {
        welcome: async (_workerId, hello) => ({
          heartbeatIntervalSeconds: 15,
          persisted: [...(store.cursors.get(hello.journalId) ?? new Map())].map(([threadId, lastSeq]) => ({
            threadId,
            lastSeq,
          })),
        }),
      },
    });

    const runtime = ManagedRuntime.make(Journal.layer(join(dir, "journal.db")));
    const journalId = await runtime.runPromise(Effect.map(Journal, (j) => j.journalId));

    // Worker produced events while the gateway was unreachable.
    await runtime.runPromise(
      Effect.gen(function* () {
        const journal = yield* Journal;

        for (const chunk of ["a", "b", "c"]) yield* journal.append("t1", delta(chunk));

        for (const chunk of ["x", "y"]) yield* journal.append("t2", delta(chunk));
      }),
    );

    // First connection: everything is sent; the gateway commits t1 only up to 2 and t2 fully.
    let link = await connect(runtime, gateway.server.url);
    let connection = await gateway.nextConnection();
    const first = await take(connection.messages, 5);

    for (const m of first) if (m.payload.case === "threadEvent") store.persist(journalId, m.payload.value);
    store.commit(journalId, "t1", 2n);
    store.commit(journalId, "t2", 2n);
    connection.send({ case: "eventAck", value: { threadId: "t1", ackSeq: 2n } });
    connection.send({ case: "eventAck", value: { threadId: "t2", ackSeq: 2n } });

    for (const m of await take(link.messages, 2)) {
      if (m.payload.case === "eventAck") await runtime.runPromise(applyAck(m.payload.value));
    }

    expect(
      first.map((m) =>
        m.payload.case === "threadEvent" ? `${m.payload.value.threadId}:${m.payload.value.journalSeq}` : "?",
      ),
    ).toEqual(["t1:1", "t1:2", "t1:3", "t2:1", "t2:2"]);
    link.close();
    await connection.closed;

    // Reconnect: Hello says t1 has unacked events up to 3; Welcome says 2 is persisted -> only t1:3 is resent.
    const hello = await runtime.runPromise(journalHello());
    expect(hello.threads).toEqual([{ threadId: "t1", lastSeq: 3n }]);
    link = await connect(runtime, gateway.server.url);
    connection = await gateway.nextConnection();
    const [resent] = await take(connection.messages, 1);

    if (resent?.payload.case !== "threadEvent") throw new Error("expected a resent event");
    expect(resent.payload.value.journalSeq).toBe(3n);
    store.persist(journalId, resent.payload.value);
    expect(store.duplicates).toBe(1); // same event_id as in the first delivery: the gateway ignores it
    expect(store.stored.size).toBe(5);

    link.close();
    await connection.closed;
    await runtime.dispose();
    await gateway.link.shutdown();
    await gateway.server.close();
  });

  test("a reinstalled worker starts a new journal: old cursors do not apply", async () => {
    const id = async (path: string) => {
      const runtime = ManagedRuntime.make(Journal.layer(path));

      try {
        return await runtime.runPromise(Effect.map(Journal, (j) => j.journalId));
      } finally {
        await runtime.dispose();
      }
    };

    expect(await id(join(dir, "a.db"))).not.toBe(await id(join(dir, "b.db")));
  });

  test("buffered cumulative ACKs commit together up to the next control frame", async () => {
    const path = join(dir, "ack-burst.db");
    const runtime = ManagedRuntime.make(Journal.layer(path));
    const gateway = await startGateway();
    const link = await connectWorker(gateway.server.url);

    try {
      const journal = await runtime.runPromise(Journal);

      for (const id of ["a", "a", "a", "b", "b"]) await runtime.runPromise(journal.append(id, delta("text")));
      const connection = await gateway.nextConnection();

      const ack = (threadId: string, ackSeq: bigint) =>
        connection.send({ case: "eventAck", value: { threadId, ackSeq } });

      ack("a", 2n);
      ack("b", 1n);
      ack("a", 1n);
      connection.send({ case: "interactionResponse", value: { requestId: "barrier" } });
      ack("b", 2n);
      connection.close();
      await link.closed;

      const [first] = await take(link.messages, 1);

      if (first?.payload.case !== "eventAck") throw new Error("Missing first acknowledgement");
      const firstAck = first.payload.value;
      const buffered = link.takeBufferedAcks();
      using db = new Database(path);
      db.exec(
        "CREATE TRIGGER reject_b BEFORE DELETE ON events WHEN OLD.thread_id='b' BEGIN SELECT RAISE(ABORT,'busy journal'); END",
      );
      const apply = () => runtime.runPromise(applyAck(firstAck, buffered));
      await expect(apply()).rejects.toMatchObject({ operation: "ack" });
      expect((await runtime.runPromise(journal.pending(new Map()))).map((row) => row.threadId)).toEqual([
        "a",
        "a",
        "a",
        "b",
        "b",
      ]);
      db.exec("DROP TRIGGER reject_b");
      expect(await apply()).toBe(3);
      const left = await runtime.runPromise(journal.pending(new Map()));
      expect(left.map((row) => [row.threadId, row.journalSeq])).toEqual([
        ["a", 3n],
        ["b", 2n],
      ]);
      expect((await take(link.messages, 2)).map((row) => row.payload.case)).toEqual([
        "interactionResponse",
        "eventAck",
      ]);
    } finally {
      link.close();
      await gateway.link.shutdown();
      await gateway.server.close(0);
      await runtime.dispose();
    }
  });
});

test("heartbeat and cumulative ACKs progress during paged replay with a live turn end behind the backlog", async () => {
  const root = tempDir("canopy-window-");
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
  const journal = await runtime.runPromise(Journal);
  const host = new WorkerHost({ runtime, dataDir: root, clientVersion: "test" });
  const gateway = await startGateway({ link: { welcome: async () => ({ heartbeatIntervalSeconds: 1 }) } });
  let serving: Promise<unknown> | undefined;
  let link: GatewayLink | undefined;

  try {
    await runtime.runPromise(journal.append("source", { turnId: "turn-1", body: { case: "turnStarted", value: {} } }));

    for (let i = 1; i < 510; i++) await runtime.runPromise(journal.append("source", delta("text")));
    link = await connectWorker(gateway.server.url);
    const connection = await gateway.nextConnection();
    serving = serveLink(link, host, runtime);
    const reader = connection.messages[Symbol.asyncIterator]();
    const seen: bigint[] = [];

    async function untilHeartbeatAfter(seq: number) {
      for (;;) {
        const { done, value } = await reader.next();

        if (done) throw new Error("link closed before heartbeat");

        if (value.payload.case === "threadEvent") seen.push(value.payload.value.journalSeq);

        if (value.payload.case === "heartbeat" && seen.length >= seq) break;
      }
    }

    await untilHeartbeatAfter(250);
    expect(seen).toEqual(Array.from({ length: 250 }, (_, i) => BigInt(i + 1)));
    // A real host publication arrives while the gateway withholds the first window's ACK.
    expect((await host.recover()).turns).toBe(1);
    connection.send({ case: "eventAck", value: { threadId: "source", ackSeq: 100n } });
    await untilHeartbeatAfter(350);
    expect(seen.length).toBe(350);
    connection.send({ case: "eventAck", value: { threadId: "source", ackSeq: 350n } });

    while (seen.length < 511) {
      const { done, value } = await reader.next();

      if (done) throw new Error("link closed before turn end");

      if (value.payload.case !== "threadEvent") continue;
      seen.push(value.payload.value.journalSeq);

      if (seen.length === 511) expect(value.payload.value.body.case).toBe("turnFinished");
    }

    expect(seen).toEqual(Array.from({ length: 511 }, (_, i) => BigInt(i + 1)));
    connection.send({ case: "eventAck", value: { threadId: "source", ackSeq: 511n } });
    expect(await host.flush(5000)).toBe(true);
  } finally {
    link?.close();
    await serving;
    await host.close();
    await runtime.dispose();
    await gateway.link.shutdown();
    await gateway.server.close(0);
  }
}, 20000);

test("an event larger than the queue budget can cross alone while another thread keeps its own credits", async () => {
  const root = tempDir("canopy-jumbo-window-");
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
  const journal = await runtime.runPromise(Journal);
  const gateway = await startGateway();
  const link = await connectWorker(gateway.server.url);

  try {
    const connection = await gateway.nextConnection();
    const length = 17 * 1024 * 1024;
    await runtime.runPromise(journal.append("bulk", delta("x".repeat(length))));
    await runtime.runPromise(journal.append("bulk", delta("tail")));
    await runtime.runPromise(journal.append("healthy", delta("ok")));
    const first = take(connection.messages, 2);
    expect(await runtime.runPromise(resendPending(link))).toBe(2);
    const frames = (await first).map((message) => message.payload);
    expect(frames.map((p) => p.case === "threadEvent" && p.value.threadId)).toEqual(["bulk", "healthy"]);
    const event = frames[0]?.case === "threadEvent" && frames[0].value;
    expect(event && event.body.case === "itemDelta" && event.body.value.chunk.length).toBe(length);
    connection.send({ case: "eventAck", value: { threadId: "bulk", ackSeq: 1n } });
    const [ack] = await take(link.messages, 1);

    if (ack?.payload.case !== "eventAck") throw new Error("expected EventAck");
    await runtime.runPromise(applyAck(ack.payload.value));
    const [tail] = await take(connection.messages, 1);
    expect(tail?.payload).toMatchObject({ case: "threadEvent", value: { threadId: "bulk", journalSeq: 2n } });
  } finally {
    link.close();
    await link.closed;
    await gateway.link.shutdown();
    await gateway.server.close(0);
    await runtime.dispose();
  }
}, 15000);

test("four unknown threads retain their journals without starving live events, and a late ACK resumes a parked thread", async () => {
  const root = tempDir("canopy-parked-window-");
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
  const journal = await runtime.runPromise(Journal);
  const gateway = await startGateway({ link: { welcome: async () => ({ heartbeatIntervalSeconds: 1 }) } });
  const host = new WorkerHost({ runtime, dataDir: root, clientVersion: "test" });
  const link = await connectWorker(gateway.server.url);
  const connection = await gateway.nextConnection();
  let serving: Promise<unknown> | undefined;
  let now = 0;
  const reader = connection.messages[Symbol.asyncIterator]();

  async function nextEvent() {
    for (;;) {
      const { value, done } = await reader.next();

      if (done) throw new Error("link closed before delivery");

      if (value.payload.case === "threadEvent") return value.payload.value;
    }
  }

  try {
    for (const id of ["removed1", "removed2", "removed3", "removed4"]) {
      Effect.runSync(journal.append(id, delta("x".repeat(4 * 1024 * 1024))));
      Effect.runSync(journal.append(id, delta("tail")));
    }

    const window = journalWindow(journal, link, undefined, undefined, () => now);
    serving = serveLink(link, host, runtime);
    const counts = new Map<string, number>();

    for (let i = 0; i < 4; i++) {
      const event = await nextEvent();
      counts.set(event.threadId, (counts.get(event.threadId) ?? 0) + 1);
    }

    expect(Object.fromEntries(counts)).toEqual({ removed1: 1, removed2: 1, removed3: 1, removed4: 1 });
    window.publish(Effect.runSync(journal.append("live", delta("new"))));
    expect(await window.fill()).toBe(0);
    now = 30_001;
    expect(await nextEvent()).toMatchObject({ threadId: "live", journalSeq: 1n });
    const prefix = Effect.runSync(journal.deliveryPage("removed1", 0n, 1n, 1, 1));
    expect(prefix[0]?.event.journalSeq).toBe(1n);
    connection.send({ case: "eventAck", value: { threadId: "removed1", ackSeq: 1n } });
    expect(await nextEvent()).toMatchObject({ threadId: "removed1", journalSeq: 2n });
  } finally {
    link.close();
    await serving;
    await host.close();
    await runtime.dispose();
    await gateway.link.shutdown();
    await gateway.server.close(0);
  }
}, 20_000);
