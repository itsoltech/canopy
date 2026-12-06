import { expect, test } from "bun:test";
import { join } from "node:path";
import { ItemDeltaField, Provider } from "@canopy/contracts";
import { EVENT_CREDIT } from "@canopy/domain/release/protocol";
import { tempDir } from "@canopy/testing";
import type { GatewayLink } from "@canopy/worker/gateway-link";
import { Journal } from "@canopy/worker/journal";
import { serveLink, WorkerHost } from "@canopy/worker/runtime";
import { ManagedRuntime } from "effect";
import { journalWindow } from "../../apps/worker/src/gateway-link/delivery.ts";
import { connectWorker, startGateway, take } from "./helpers.ts";

type Gateway = Awaited<ReturnType<typeof startGateway>>;

type WorkerLink = Awaited<ReturnType<typeof connectWorker>>;

function textEvent(threadId: string, seq: number, rawBytes = 0) {
  return {
    case: "threadEvent" as const,
    value: {
      threadId,
      turnId: "turn",
      journalSeq: BigInt(seq),
      eventId: `${threadId}-${seq}`,
      body: { case: "itemDelta" as const, value: { itemId: "m1", field: ItemDeltaField.TEXT, chunk: "x" } },
      rawJson: "x".repeat(rawBytes),
    },
  };
}

async function linked(options?: Parameters<typeof startGateway>[0]) {
  const gateway = await startGateway(options);
  const link = await connectWorker(gateway.server.url);

  return { gateway, link, connection: await gateway.nextConnection() };
}

/** A failed run closes the link under queued writes; Promise.all still reports their rejection. */
function observed(write: Promise<void>) {
  write.catch(() => {});

  return write;
}

async function stop(gateway: Gateway, link: GatewayLink) {
  // A stalled gateway reader would never see a half-close.
  link.cancel?.();
  await link.closed;
  await gateway.link.shutdown();
  await gateway.server.close(0);
}

/** Scripted worker: answers each received command with its own ID, queued behind the events already written. */
function echoCommands(link: WorkerLink, writes: Promise<void>[], received: string[]) {
  void (async () => {
    for await (const message of link.messages) {
      if (message.payload.case !== "command") continue;
      const { commandId, kind } = message.payload.value;
      received.push(`${kind.case}:${commandId}`);
      writes.push(observed(link.write({ case: "commandResult", value: { commandId, ok: true } }, { lane: "data" })));
    }
  })().catch(() => {});
}

test("thread, new thread, bot and interrupt replies cross a full journal credit of events while transcript ingest is stalled", async () => {
  const { gateway, link, connection } = await linked();
  const threads = ["t-1", "t-2", "t-3", "t-4"];
  // The whole event-count credit (1000 events, 250 per thread) of ~16 KiB each, inside the 16 MiB byte credit and
  // 4 MiB per thread: far past the former 256-frame inbox.
  const perThread = 250;
  const writes: Promise<void>[] = [];
  const received: string[] = [];

  try {
    for (let seq = 1; seq <= perThread; seq++)
      for (const thread of threads) writes.push(observed(link.write(textEvent(thread, seq, 16 * 1024))));
    echoCommands(link, writes, received);

    // Nothing reads connection.messages: the gateway's ingest consumer is stalled for the whole exchange.
    const replies = await Promise.all([
      connection.sendCommand(
        { case: "steerTurn", value: { threadId: "t-1", turnId: "turn", inputId: "input", input: { text: "next" } } },
        2_000,
      ),
      connection.sendCommand({ case: "runBotTurn", value: { botId: "bot", turnId: "bot-turn", input: "hi" } }, 2_000),
      connection.sendCommand({ case: "interruptTurn", value: { threadId: "t-2", turnId: "turn" } }, 2_000),
      connection.sendCommand(
        { case: "createThread", value: { thread: { threadId: "new", provider: Provider.CLAUDE, cwd: "/tmp" } } },
        2_000,
      ),
    ]);

    expect(replies.every((reply) => reply.ok)).toBe(true);
    expect(received.toSorted()).toEqual(
      [
        `steerTurn:${replies[0].commandId}`,
        `runBotTurn:${replies[1].commandId}`,
        `interruptTurn:${replies[2].commandId}`,
        `createThread:${replies[3].commandId}`,
      ].toSorted(),
    );

    const events = await take(connection.messages, threads.length * perThread);

    const bytes = events.reduce(
      (sum, { payload }) => sum + (payload.case === "threadEvent" ? payload.value.rawJson.length : 0),
      0,
    );

    expect(bytes).toBeGreaterThan(15 * 1024 * 1024);
    expect(bytes).toBeLessThan(EVENT_CREDIT.bytes);
    await Promise.all(writes);

    for (const thread of threads)
      expect(
        events.flatMap(({ payload }) =>
          payload.case === "threadEvent" && payload.value.threadId === thread ? [payload.value.journalSeq] : [],
        ),
      ).toEqual(Array.from({ length: perThread }, (_, i) => BigInt(i + 1)));
  } finally {
    await stop(gateway, link);
    // A failed run leaves writes queued behind the stalled pump; closing the link rejects them.
    await Promise.allSettled(writes);
  }
});

test("TURN_NOT_RUNNING resolves only after the events sent before it are persisted for that thread", async () => {
  const received = Promise.withResolvers<void>();

  const { gateway, link, connection } = await linked({
    link: {
      onMessage(_connection, message) {
        if (message.payload.case === "commandResult") received.resolve();

        return false;
      },
    },
  });

  try {
    const commandId = Bun.randomUUIDv7();
    let settled = false;

    const result = connection
      .sendCommand({ case: "interruptTurn", value: { threadId: "t-1", turnId: "turn" } }, 5_000, commandId)
      .finally(() => (settled = true));

    for (let seq = 1; seq <= 3; seq++) await link.write(textEvent("t-1", seq));
    await link.write(
      {
        case: "commandResult",
        value: { commandId, ok: false, errorCode: "TURN_NOT_RUNNING", errorMessage: "the turn is not running" },
      },
      { lane: "data" },
    );

    expect((await take(connection.messages, 3)).length).toBe(3);
    await received.promise;
    await Bun.sleep(0);
    expect(settled).toBe(false);

    connection.send({ case: "eventAck", value: { threadId: "t-1", ackSeq: 2n } });
    await Bun.sleep(0);
    expect(settled).toBe(false);

    connection.send({ case: "eventAck", value: { threadId: "t-1", ackSeq: 3n } });
    expect((await result).errorCode).toBe("TURN_NOT_RUNNING");
  } finally {
    await stop(gateway, link);
  }
});

test("a worker sends TURN_NOT_RUNNING only after the thread's journaled events, beyond its first credit window", async () => {
  const root = tempDir("canopy-not-running-");
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
  const journal = await runtime.runPromise(Journal);
  const host = new WorkerHost({ runtime, dataDir: root, clientVersion: "test" });
  const commandId = Bun.randomUUIDv7();
  let events = 0;
  let eventsAtResult = -1;

  const gateway = await startGateway({
    link: {
      onMessage(_connection, { payload }) {
        if (payload.case === "threadEvent") events++;

        if (payload.case === "commandResult" && payload.value.commandId === commandId) eventsAtResult = events;

        return false;
      },
    },
  });

  let link: GatewayLink | undefined;
  let serving: Promise<unknown> | undefined;
  // More than the per-thread credit, so the tail waits for an ACK while the interrupt is answered.
  const total = 300;

  try {
    for (let seq = 1; seq <= total; seq++)
      await runtime.runPromise(journal.append("t-1", { turnId: "turn", body: textEvent("t-1", seq).value.body }));
    link = await connectWorker(gateway.server.url);
    const connection = await gateway.nextConnection();
    serving = serveLink(link, host, runtime);

    const result = connection.sendCommand(
      { case: "interruptTurn", value: { threadId: "t-1", turnId: "turn" } },
      10_000,
      commandId,
    );

    const reader = (async () => {
      for await (const { payload } of connection.messages)
        if (payload.case === "threadEvent" && payload.value.journalSeq === BigInt(total)) {
          connection.send({ case: "eventAck", value: { threadId: "t-1", ackSeq: BigInt(total) } });

          return;
        }
    })();

    while (!(await runtime.runPromise(journal.commandResult(commandId)))) await Bun.sleep(10);
    // A second interrupt on an unrelated thread can complete while the first one's reply waits for credit.
    const other = await connection.sendCommand({ case: "interruptTurn", value: { threadId: "other", turnId: "turn" } });
    expect(other.errorCode).toBe("TURN_NOT_RUNNING");
    expect(eventsAtResult).toBe(-1);
    // The serving window: a cancelled publication wait ends without waiting for the tail; another keeps its own.
    const window = journalWindow(journal, link);
    const cancel = new AbortController();
    const abandoned = window.afterPublished("t-1", cancel.signal);
    const kept = window.afterPublished("t-1");
    cancel.abort();
    expect(await abandoned).toBe(false);
    connection.send({ case: "eventAck", value: { threadId: "t-1", ackSeq: 250n } });

    expect((await result).errorCode).toBe("TURN_NOT_RUNNING");
    expect(eventsAtResult).toBe(total);
    expect(await kept).toBe(true);
    await reader;
  } finally {
    link?.close();
    await serving;
    await host.close();
    await runtime.dispose();
    await gateway.link.shutdown();
    await gateway.server.close(0);
  }
}, 20_000);
