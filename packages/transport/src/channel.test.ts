import { describe, expect, test } from "bun:test";
import { AsyncChannel } from "./channel.ts";

describe("AsyncChannel", () => {
  test("delivers values pushed before and after the consumer starts", async () => {
    const channel = new AsyncChannel<number>();
    channel.push(1);
    const iterator = channel[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({ value: 1, done: false });
    const second = iterator.next();
    channel.push(2);
    expect(await second).toEqual({ value: 2, done: false });
    const third = iterator.next();
    channel.push(3);
    channel.close();
    expect(await third).toEqual({ value: 3, done: false });
    expect((await iterator.next()).done).toBe(true);
  });

  test("delivers buffered values before the close error", async () => {
    const channel = new AsyncChannel<number>();
    channel.push(1);
    channel.close(new Error("boom"));
    const iterator = channel[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({ value: 1, done: false });
    await expect(iterator.next()).rejects.toThrow("boom");
  });

  test("refuses pushes after close", () => {
    const channel = new AsyncChannel<number>();
    channel.close();
    expect(channel.push(1)).toBe(false);
  });

  test("an early break closes the channel", async () => {
    const channel = new AsyncChannel<number>();
    channel.push(1);
    channel.push(2);

    for await (const _ of channel) break;
    expect(channel.closed).toBe(true);
    expect(channel.push(3)).toBe(false);
  });

  test("returns the same generator on every iteration request", () => {
    const channel = new AsyncChannel<number>();
    expect(channel[Symbol.asyncIterator]()).toBe(channel[Symbol.asyncIterator]());
  });
});

test("compaction after wrap-around preserves the sealed prefix and logical head", async () => {
  const calls: number[][] = [];

  const channel = new AsyncChannel<number>({
    maxItems: 8,
    sizeOf: () => 2,
    overflow: () => new Error("overflow"),
    compact(pending) {
      calls.push([...pending]);

      return { removed: new Set([1]), fixedPrefix: 3 };
    },
  });

  for (let i = 0; i < 8; i++) channel.push(i);

  for (let i = 0; i < 5; i++) expect(channel.takeIf((n) => n === i)).toBe(i);

  for (let i = 8; i <= 14; i++) expect(channel.push(i)).toBe(true);
  expect(calls).toEqual([
    [5, 6, 7, 8, 9, 10, 11, 12, 13],
    [8, 9, 10, 11, 12, 13, 14],
  ]);
  expect(channel.takeIf((n) => n === 7)).toBeUndefined();
  channel.close();
  expect(channel.queuedBytes).toBe(16);
  expect(await Array.fromAsync(channel)).toEqual([5, 7, 8, 10, 11, 12, 13, 14]);
  expect(channel.queuedBytes).toBe(0);
});

test("lossless writers resume on dequeue, abort and discard with reserved capacity", async () => {
  const channel = new AsyncChannel<number>({ maxItems: 2, reservedItems: 1, overflow: () => new Error("overflow") });
  const abort = new AbortController();
  const live = new AbortController().signal;
  await channel.write(1, live);
  const cancelled = channel.write(2, abort.signal);
  const next = channel.write(3, live);
  abort.abort(new Error("cancelled"));
  await expect(cancelled).rejects.toThrow("cancelled");
  expect(channel.queuedItems).toBe(1);
  expect(channel.takeIf(() => true)).toBe(1);
  expect(await next).toBe(true);
  const stopped = channel.write(4, live);
  channel.discard();
  expect(await stopped).toBe(false);
  expect(channel.queuedBytes).toBe(0);
});

test("a smaller or newly arriving write cannot pass an older blocked writer", async () => {
  const ch = new AsyncChannel<string>({ maxItems: 3, maxBytes: 3, overflow: () => new Error("overflow") });
  const signal = new AbortController().signal;
  await ch.write("seed", signal, 2);
  const large = ch.write("first", signal, 3);
  const small = ch.write("second", signal, 1);
  expect(ch.queuedItems).toBe(1);
  expect(ch.takeIf(() => true)).toBe("seed");
  const latest = ch.write("third", signal, 1);
  expect(await large).toBe(true);
  expect(ch.takeIf(() => true)).toBe("first");
  expect(await Promise.all([small, latest])).toEqual([true, true]);
  ch.close();
  expect(await Array.fromAsync(ch)).toEqual(["second", "third"]);
});
