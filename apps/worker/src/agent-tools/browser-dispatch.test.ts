import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentPreviewInputSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { BrowserHandoffs, BrowserMasksLost } from "./browser-handoff.ts";
import { BrowserMcp } from "./browser-mcp.ts";
import type { MacSessionState } from "./mac-session.ts";

const temporary = tempDirs();

interface FixtureState {
  lock: MacSessionState;
  live: boolean;
  writes: number;
  rejection?: string;
}

function setup() {
  const home = temporary("browser-ack-");
  const session = crypto.randomUUID();
  const state: FixtureState = { lock: "locked", live: true, writes: 0 };

  const start = () => {
    const handoffs = new BrowserHandoffs(home, () => state.lock);
    const mcp = new BrowserMcp("unused", {}, session, handoffs);

    function call(action: string, sent?: () => Promise<void>, beforeSend?: () => void) {
      return mcp.call(
        { name: "agent_browser_" + action, arguments: { session, selector: "@e42" } },
        AbortSignal.timeout(5_000),
        async (_params, _signal, active) => {
          beforeSend?.();

          if (!active?.()) return;

          if (action !== "snapshot") state.writes++;
          await sent?.();

          if (state.rejection)
            return {
              content: [],
              isError: true,
              structuredContent: { exitCode: 1, response: { success: false, data: null, error: state.rejection } },
            };

          return { content: [] };
        },
        { browserLive: () => state.live },
      );
    }

    return { handoffs, call };
  };

  return { session, start, state };
}

test.each(["old marker", "missing key", "wrong key", "interrupted input"])(
  "missing browser masks keep the owner in control after restart (%s)",
  async (reason) => {
    const { session, start } = setup();
    const key = crypto.getRandomValues(new Uint8Array(32));
    const request = crypto.randomUUID();
    let returned = 0;

    const watch = async (handoffs: BrowserHandoffs, maskKey?: Uint8Array) => {
      const owner = handoffs.watch(
        session,
        request,
        AbortSignal.timeout(5_000),
        async () => {},
        () => {
          returned++;
        },
        maskKey,
      );

      if (!owner.ready) throw new Error("Missing browser handoff");
      await owner.ready();
      owner.handoff.acquire();

      return owner;
    };

    const first = start();
    const owner = await watch(first.handoffs, reason === "old marker" ? undefined : key);
    owner.handoff.observe(create(AgentPreviewInputSchema, { kind: "text", text: "private input" }));

    if (reason !== "interrupted input") await owner.handoff.returnControl(async () => "first-document");
    owner.release();
    first.handoffs.close();
    const restarted = start();

    const retryKey = reason === "wrong key" ? crypto.getRandomValues(new Uint8Array(32)) : key;
    const next = await watch(restarted.handoffs, reason === "missing key" ? undefined : retryKey);

    await expect(next.handoff.returnControl(async () => "current-document")).rejects.toThrow(BrowserMasksLost);
    next.release();
    expect(returned).toBe(reason === "interrupted input" ? 0 : 1);
    expect(restarted.handoffs.paused(session)).toBe(true);
    expect((await restarted.call("snapshot"))?.isError).toBe(true);

    if (reason === "missing key" || reason === "wrong key") {
      const retry = await watch(restarted.handoffs, key);
      await retry.handoff.returnControl(async () => "current-document");
      retry.release();
      expect(restarted.handoffs.privateInput(session)?.redact("Echo PRIVATEINPUT")).toBe("Echo [private]");
    }

    restarted.handoffs.close();
  },
);

test("a lost locked click fences queued input and survives unlock and restart until verified handback", async () => {
  const { session, start, state } = setup();
  const first = start();

  const lost = first.call("click", async () => {
    expect(start().handoffs.unconfirmed(session)).toBe(true);
    throw new Error("transport lost");
  });

  const queued = first.call("press");

  expect((await lost)?.isError).toBe(true);
  expect((await queued)?.isError).toBe(true);
  first.handoffs.close();
  state.lock = "on_console";
  const { call, handoffs } = start();

  expect(await call("snapshot")).toEqual({ content: [] });
  expect((await call("click"))?.isError).toBe(true);
  expect(state.writes).toBe(1);
  await expect(handoffs.run(session, async () => {})).rejects.toThrow("no confirmed reply");

  const watch = handoffs.watch(
    session,
    "manual",
    AbortSignal.timeout(5_000),
    async () => {},
    () => {},
  );

  if (!watch.handoff || !watch.ready) throw new Error("Missing handoff");
  await watch.ready();
  watch.handoff.acquire();
  await expect(watch.handoff.returnControl(async () => false)).rejects.toThrow("live browser");
  expect(handoffs.unconfirmed(session)).toBe(true);
  await watch.handoff.returnControl(async () => "current-document");
  watch.release();
  expect(handoffs.unconfirmed(session)).toBe(false);
  expect(handoffs.privateInput(session)?.document).toBe("current-document");
  handoffs.close();
});

test("only a matching native lookup failure clears the reservation on an error reply", async () => {
  const { session, start, state } = setup();
  const { call, handoffs } = start();
  state.rejection = "Unknown ref: e42";
  expect((await call("click"))?.isError).toBe(true);
  expect(handoffs.unconfirmed(session)).toBe(false);
  state.rejection = "Timed out waiting for navigation";
  expect((await call("click"))?.isError).toBe(true);
  expect(handoffs.unconfirmed(session)).toBe(true);
  expect((await call("click"))?.isError).toBe(true);
  expect(state.writes).toBe(2);
  handoffs.close();
});

test("authorization lost before native dispatch leaves no claim, lost after sending requires review", async () => {
  const { start, state, session } = setup();
  const { handoffs, call } = start();

  const end = () => {
    state.live = false;
  };

  await call("click", undefined, end);
  expect(state.writes).toBe(0);
  expect(handoffs.unconfirmed(session)).toBe(false);
  state.live = true;
  expect(await call("click")).toEqual({ content: [] });
  expect(handoffs.unconfirmed(session)).toBe(false);
  expect((await call("press", async () => end()))?.isError).toBe(true);
  state.live = true;
  expect((await call("click"))?.isError).toBe(true);
  expect(state.writes).toBe(2);

  await expect(
    handoffs.archive(session, async () => {
      throw new Error("still open");
    }),
  ).rejects.toThrow("still open");
  expect(handoffs.unconfirmed(session)).toBe(true);
  await handoffs.archive(session, async () => {});
  expect(handoffs.unconfirmed(session)).toBe(false);
  handoffs.close();
});
