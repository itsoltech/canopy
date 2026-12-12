import { describe, expect, test } from "bun:test";
import { queryCache, settle } from "./shared-query.fixture.ts";

/** A fetch whose calls are counted and answered by the test. */
function controlled<T>() {
  const calls: { resolve: (value: T) => void; reject: (cause: Error) => void; signal: AbortSignal }[] = [];

  const fetch = (signal: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      calls.push({ resolve, reject, signal });
    });

  return { fetch, calls };
}

describe("shared session reads", () => {
  test("consumers of one key share one request and an empty result counts as loaded", async () => {
    const { cache } = queryCache({ coalesceMs: 0 });
    const reader = controlled<string[]>();
    const changes: number[] = [];
    const stop = [1, 2, 3].map((n) => cache.watch("ListProxies", reader.fetch, () => changes.push(n)));
    const read = cache.read("ListProxies", reader.fetch);

    expect(reader.calls).toHaveLength(1);
    reader.calls[0]!.resolve([]);
    expect(await read).toEqual([]);
    expect(cache.snapshot("ListProxies")).toMatchObject({ data: [], loaded: true, loading: false });
    await cache.read("ListProxies", reader.fetch);
    stop.forEach((unsubscribe) => unsubscribe());
    cache.watch("ListProxies", reader.fetch, () => {});
    expect(reader.calls).toHaveLength(1);
  });

  test("a burst of invalidations reads once, and once more if it arrives during the read", async () => {
    const { cache, clock } = queryCache({ coalesceMs: 10 });
    const reader = controlled<number>();
    cache.watch("ListWorkerRecords", reader.fetch, () => {});
    reader.calls[0]!.resolve(1);
    await settle();

    for (let n = 0; n < 8; n++) cache.invalidate("ListWorkerRecords");
    expect(cache.snapshot("ListWorkerRecords").stale).toBe(true);
    await clock.advance(9);
    expect(reader.calls).toHaveLength(1);
    await clock.advance(1);
    expect(reader.calls).toHaveLength(2);
    // A window polling during the feed's refresh joins it, even when the previous result is very recent.
    const poll = cache.read("ListWorkerRecords", reader.fetch, 1000);

    for (let n = 0; n < 8; n++) cache.invalidate("ListWorkerRecords");
    await clock.advance(10);
    expect(reader.calls).toHaveLength(2);
    reader.calls[1]!.resolve(2);
    expect(await poll).toBe(2);
    await settle();
    expect(reader.calls).toHaveLength(3);
    reader.calls[2]!.resolve(3);
    await settle();
    expect(cache.snapshot("ListWorkerRecords")).toMatchObject({ data: 3, stale: false, loading: false });
    expect(reader.calls).toHaveLength(3);
  });

  test("an unwatched key is only marked stale and reads on its next use", async () => {
    const { cache, clock } = queryCache({ coalesceMs: 0 });
    const reader = controlled<number>();
    const read = cache.read("GetAgentEnvironment", reader.fetch);
    reader.calls[0]!.resolve(1);
    await read;
    cache.invalidate((key) => key.startsWith("GetAgent"));
    await clock.advance(0);
    expect(reader.calls).toHaveLength(1);
    const again = cache.read("GetAgentEnvironment", reader.fetch);
    reader.calls[1]!.resolve(2);
    expect(await again).toBe(2);
  });

  test("a scheduled refresh follows the remaining watcher and stays idle after the last one leaves", async () => {
    const { cache, clock } = queryCache({ coalesceMs: 10 });
    const key = "GitHubAvatar:pr:author";
    const reads: string[] = [];

    const reader = (view: string) => async () => {
      reads.push(view);

      return view;
    };

    const stopHeader = cache.watch(key, reader("header"), () => {});
    const stopSummary = cache.watch(key, reader("summary"), () => {});
    await settle();
    cache.invalidate(key);
    stopSummary();
    await clock.advance(10);
    expect(reads).toEqual(["header", "header"]);

    cache.invalidate(key);
    stopHeader();
    await clock.advance(10);
    expect(cache.snapshot(key).stale).toBe(true);
    expect(reads).toEqual(["header", "header"]);
    expect(await cache.read(key, reader("next panel"))).toBe("next panel");
  });

  test("a read started before a set value is older and does not overwrite it", async () => {
    const { cache, clock } = queryCache({ coalesceMs: 0 });
    const reader = controlled<string>();
    cache.watch("GetSettings", reader.fetch, () => {});
    cache.set("GetSettings", "from mutation");
    reader.calls[0]!.resolve("older read");
    await settle();
    expect(cache.snapshot("GetSettings")).toMatchObject({ data: "from mutation", loaded: true });
    // The dropped read may have held other changes: one more read follows it.
    expect(reader.calls).toHaveLength(2);
    reader.calls[1]!.resolve("newest read");
    await settle();
    expect(cache.snapshot("GetSettings")).toMatchObject({ data: "newest read", loading: false });
    cache.set<string>("GetSettings", (current) => `${current}, updated`);
    expect(cache.snapshot<string>("GetSettings").data).toBe("newest read, updated");
    expect(reader.calls).toHaveLength(2);

    cache.invalidate("GetSettings");
    await clock.advance(0);
    expect(reader.calls).toHaveLength(3);
    cache.set("GetSettings", "complete server projection", true);
    reader.calls[2]!.resolve("superseded response");
    await settle();
    expect(cache.snapshot("GetSettings")).toMatchObject({ data: "complete server projection", loading: false });
    expect(reader.calls).toHaveLength(3);
    cache.dispose();
  });

  test("a failed read keeps the last value and reports the error", async () => {
    const { cache, clock } = queryCache({ coalesceMs: 0, failure: () => "Could not load proxies." });
    const reader = controlled<string>();
    cache.watch("ListProxies", reader.fetch, () => {});
    reader.calls[0]!.resolve("first");
    await settle();
    cache.invalidate("ListProxies");
    await clock.advance(0);
    reader.calls[1]!.reject(new Error("unavailable"));
    await settle();
    expect(cache.snapshot("ListProxies")).toMatchObject({
      data: "first",
      loaded: true,
      error: "Could not load proxies.",
    });
  });

  test("forget and dispose fence reads in flight", async () => {
    const { cache, QueryCacheDisposed } = queryCache({ coalesceMs: 0 });
    const reader = controlled<string>();
    const read = cache.read("ListModels:node-b", reader.fetch);
    cache.forget((key) => key.endsWith(":node-b"));
    expect(reader.calls[0]!.signal.aborted).toBe(true);
    reader.calls[0]!.resolve("unlinked home");
    await expect(read).rejects.toBeInstanceOf(QueryCacheDisposed);
    expect(cache.snapshot("ListModels:node-b").loaded).toBe(false);

    const watched = controlled<string>();
    cache.watch("ListBots", watched.fetch, () => {});
    cache.dispose();
    watched.calls[0]!.resolve("previous owner");
    await settle();
    expect(cache.snapshot("ListBots").data).toBeUndefined();
    await expect(cache.read("ListBots", watched.fetch)).rejects.toBeInstanceOf(QueryCacheDisposed);
    expect(watched.calls).toHaveLength(1);
  });

  test("a forgotten watched key reads again for its consumers", async () => {
    const { cache } = queryCache({ coalesceMs: 0 });
    const reader = controlled<string>();
    const seen: (string | undefined)[] = [];
    cache.watch("GetComputers", reader.fetch, () => seen.push(cache.snapshot<string>("GetComputers").data));
    reader.calls[0]!.resolve("linked");
    await settle();
    cache.forget("GetComputers");
    expect(reader.calls).toHaveLength(2);
    reader.calls[1]!.resolve("after unlink");
    await settle();
    expect(cache.snapshot("GetComputers").data).toBe("after unlink");
    expect(seen).toContain(undefined);
  });

  test("a new watcher reads a value older than its bound again; a current one is shared", async () => {
    const { cache, clock } = queryCache({ coalesceMs: 0 });
    let reads = 0;
    const fetch = async () => ++reads;
    cache.watch("GetComputers", fetch, () => {}, 50)();
    await settle();
    await clock.advance(50);
    cache.watch("GetComputers", fetch, () => {}, 50)();
    await settle();
    expect(reads).toBe(1);
    await clock.advance(1);
    cache.watch("GetComputers", fetch, () => {}, 50)();
    await settle();
    expect(reads).toBe(2);
  });

  test("unwatched entries stay within the LRU bound", async () => {
    const { cache } = queryCache({ idle: 2, coalesceMs: 0 });

    for (const key of ["a", "b", "c", "d"]) await cache.read(key, async () => key);
    const watched = controlled<string>();
    cache.watch("e", watched.fetch, () => {});
    watched.calls[0]!.resolve("e");
    await settle();
    expect(["a", "b", "c", "d"].filter((key) => cache.snapshot(key).loaded)).toEqual(["c", "d"]);
    expect(cache.snapshot("e").loaded).toBe(true);

    // All three screens leave before their reads finish. The oldest request completes last.
    const pending = controlled<string>();

    for (const key of ["f", "g", "h"]) cache.watch(key, pending.fetch, () => {})();
    pending.calls[2]!.resolve("h");
    pending.calls[1]!.resolve("g");
    pending.calls[0]!.resolve("f");
    await settle();
    expect(["c", "d", "e", "f", "g", "h"].filter((key) => cache.snapshot(key).loaded)).toEqual(["e", "g", "h"]);
  });
});

test("a departing reader releases only its own wait and the last cancellation preserves the snapshot", async () => {
  const { cache } = queryCache();
  cache.set("status", "before");
  const reader = controlled<string>();
  const a = new AbortController();
  const b = new AbortController();
  const first = cache.read("status", reader.fetch, -1, a.signal);
  const second = cache.read("status", reader.fetch, -1, b.signal);
  a.abort();
  await expect(first).rejects.toThrow();
  expect(reader.calls).toHaveLength(1);
  expect(reader.calls[0]!.signal.aborted).toBe(false);
  b.abort();
  await expect(second).rejects.toThrow();
  expect(reader.calls[0]!.signal.aborted).toBe(true);
  expect(cache.snapshot("status")).toMatchObject({ loading: false, stale: true, data: "before" });
  expect(await cache.read("status", async () => "fresh")).toBe("fresh");
  reader.calls[0]!.resolve("abandoned");
  await settle();
  expect(cache.snapshot("status").data).toBe("fresh");
});
