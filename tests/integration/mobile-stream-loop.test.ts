import { describe, expect, test } from "bun:test";
import { Code, ConnectError } from "@connectrpc/connect";
import { ConnectionRecovery } from "@canopy/client-state/connection-recovery";
import { runStream, type StreamClock } from "../../apps/mobile/src/state/stream-loop.ts";

type Step = "ready" | "partial" | { elapse: number } | "fail" | "stop";

/** Advances only when the loop sleeps or a scripted attempt takes time. */
class ManualClock implements StreamClock {
  current = 1_000_000;
  readonly sleeps: number[] = [];
  now = () => this.current;
  sleep = async (ms: number) => {
    this.sleeps.push(ms);
    this.current += ms;
  };
}

/** Each attempt runs its steps in order; a subscription ending without "fail" or "stop" ends cleanly. */
function scripted(attempts: Step[][], clock: ManualClock, controller: AbortController) {
  let index = 0;

  return {
    starts: () => index,
    async *start() {
      for (const step of attempts[index++] ?? ["stop"]) {
        if (step === "fail") throw new ConnectError("Disconnected", Code.Unavailable);

        if (step === "stop") {
          controller.abort();
          throw new ConnectError("Canceled", Code.Canceled);
        }

        if (step === "ready" || step === "partial") yield step;
        else clock.current += step.elapse;
      }
    },
  };
}

function run(attempts: Step[][], options: { planned?: boolean; cooldown?: (now: number) => number } = {}) {
  const clock = new ManualClock();
  const controller = new AbortController();
  const source = scripted(attempts, clock, controller);
  const failures: Code[] = [];
  const cooldown = options.cooldown ?? (() => 0);

  const done = runStream({
    signal: controller.signal,
    recovery: new ConnectionRecovery(10_000),
    clock,
    start: () => source.start(),
    receive: (step) => step === "ready",
    failed(error) {
      failures.push(error.code);

      return true;
    },
    started() {},
    publish() {},
    retryAt: () => cooldown(clock.current),
    planned: () => options.planned ?? false,
  });

  return { done, clock, failures, starts: source.starts };
}

/** Documented reconnect backoff: 1 s doubling up to 30 s, with up to 20 % downward jitter. */
const backoff = (attempt: number) => {
  const delay = Math.min(30_000, 1000 * 2 ** attempt);

  return [delay * 0.8, delay] as const;
};

function expectBackoff(sleeps: number[], attempts: number[]) {
  expect(sleeps).toHaveLength(attempts.length);
  sleeps.forEach((sleep, index) => {
    const [low, high] = backoff(attempts[index]!);
    expect(sleep).toBeGreaterThanOrEqual(low);
    expect(sleep).toBeLessThanOrEqual(high);
  });
}

describe("mobile stream reconnect loop", () => {
  test("drops back off; only a ready stream that stayed live for the stable window resets the delay", async () => {
    const { done, clock, failures, starts } = run([
      ["fail"],
      ["partial", { elapse: 60_000 }, "fail"],
      ["ready", { elapse: 10_000 }, "fail"],
      ["ready", { elapse: 1000 }, "fail"],
      ["ready", { elapse: 9999 }, "fail"],
      ["stop"],
    ]);

    await done;

    // A partial replay is not stable service, and neither is a ready stream that dropped within 10 s.
    expectBackoff(clock.sleeps, [0, 1, 0, 1, 2]);
    expect(failures).toEqual(Array(5).fill(Code.Unavailable));
    expect(starts()).toBe(6);
  });

  test("a clean end of the stream is retried like a drop", async () => {
    const { done, clock, failures, starts } = run([["ready"], ["ready"], ["stop"]]);
    await done;

    expectBackoff(clock.sleeps, [0, 1]);
    expect(failures).toEqual([Code.Unavailable, Code.Unavailable]);
    expect(starts()).toBe(3);
  });

  test("a shared route cooldown later than the stream backoff decides the next attempt", async () => {
    const { done, clock } = run([["fail"], ["fail"], ["stop"]], { cooldown: (now) => now + 25_000 });
    await done;

    expect(clock.sleeps).toEqual([25_000, 25_000]);
  });

  test("suspension during a burst closes the iterator before pulling another frame", async () => {
    const clock = new ManualClock();
    const controller = new AbortController();
    const received: number[] = [];
    let pulled = 0;
    let closed = false;
    clock.sleep = async () => {
      controller.abort();
    };

    await runStream({
      signal: controller.signal,
      recovery: new ConnectionRecovery(),
      clock,
      async *start() {
        try {
          while (pulled < 100) yield ++pulled;
        } finally {
          closed = true;
        }
      },
      receive(value) {
        received.push(value);
        clock.current += 2;

        return null;
      },
      failed(error) {
        throw error;
      },
      started() {},
      publish() {},
      retryAt: () => 0,
      planned: () => false,
    });

    expect(received).toEqual([1, 2, 3]);
    expect(pulled).toBe(3);
    expect(closed).toBe(true);
  });

  test("during a planned gateway restart retries start 2.5 s after the previous attempt, ignoring cooldowns", async () => {
    const { done, clock, starts } = run(
      [["fail"], [{ elapse: 1000 }, "fail"], ["ready", { elapse: 4000 }, "fail"], ["fail"], ["stop"]],
      { planned: true, cooldown: (now) => now + 30_000 },
    );

    await done;

    expect(clock.sleeps).toEqual([2500, 1500, 0, 2500]);
    expect(starts()).toBe(5);
  });

  test("stopping during the wait ends the loop without another subscription", async () => {
    const controller = new AbortController();
    const source = scripted([["fail"]], new ManualClock(), controller);
    const failures: Code[] = [];

    const done = runStream({
      signal: controller.signal,
      recovery: new ConnectionRecovery(),
      start: () => source.start(),
      receive: () => true,
      failed(error) {
        failures.push(error.code);

        return true;
      },
      started() {},
      // The real clock: without the abort this wait would last a minute.
      publish() {
        if (failures.length) setTimeout(() => controller.abort(), 0);
      },
      retryAt: () => Date.now() + 60_000,
      planned: () => false,
    });

    await done;
    expect(source.starts()).toBe(1);
    expect(failures).toEqual([Code.Unavailable]);
  });
});
