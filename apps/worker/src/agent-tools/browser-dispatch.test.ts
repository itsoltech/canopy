import { expect, test } from "bun:test";
import { tempDirs } from "@canopy/testing";
import { BrowserHandoffs } from "./browser-handoff.ts";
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
