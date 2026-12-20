import { expect } from "bun:test";
import { join } from "node:path";
import { AgentTool, type ToolCall } from "@canopy/contracts";
import { previewSelection, watchPreviewActivity } from "@canopy/client-state/thread-preview-activity";
import { objectsOf, parseJson, parseObject, str } from "@canopy/domain/json";
import { eventually, type ScriptedTestGateway } from "./gateway.ts";
import { snapshot } from "./thread-move.ts";
import type { Checkout, subscription } from "./browser-handoff-shop.ts";
import type { VaultSite } from "./browser-handoff-vault.ts";

import type { RecoverySite, ProfileSite } from "./browser-handoff-sites.ts";

type Subscription = ReturnType<typeof subscription>;

export type Shop = Checkout | Subscription | VaultSite | ProfileSite | RecoverySite;

export type Thread = { gw: ScriptedTestGateway; threadId: string };

// Discover the browser from the live private chat, before the owner has a handoff card.
// Neither the worker session nor an id from the test database can stand in for that source.
export async function checkoutPreview(gw: ScriptedTestGateway, botId: string, shop: Checkout) {
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(180_000)]);

  try {
    for await (const chat of gw.api.watchBotConversation({ botId }, { signal, timeoutMs: 0 })) {
      if (chat.messages.some((m) => m.browserHandoffId || m.failed)) break;
      const turn = chat.previewTurns[0];

      if (!turn) continue;
      expect(chat.previewTurns.length).toBe(1);

      for await (const current of watchPreviewActivity(gw.api, turn, signal)) {
        if (!current) continue;
        const selected = previewSelection(current.activity, current.nodeId);

        if (selected?.tool !== AgentTool.BROWSER) throw new Error("Expected browser activity");
        const { threadId, turnId } = turn;

        const scope = {
          tool: selected.tool,
          app: selected.target?.app ?? "",
          windowId: selected.target?.windowId ?? "",
          platform: selected.target?.platform ?? "",
          deviceId: selected.target?.deviceId ?? "",
        };

        for await (const event of gw.api.watchAgentPreview(
          { threadId, scope, maxFps: 4 },
          { signal, timeoutMs: 40_000 },
        )) {
          if (event.browserHandoffId || event.browserReturned || event.state === "error") break;

          if (event.state !== "frame" || (event.url !== shop.site.url.href && event.url !== shop.cart)) continue;
          expect(event.width > 0 && event.height > 0 && event.frameId > 0n).toBe(true);
          expect(event.mimeType).toBe("image/jpeg");
          expect(event.data[0] === 0xff && event.data[1] === 0xd8 && event.data.at(-1) === 0xd9).toBe(true);

          return { threadId, turnId };
        }

        throw new Error("Missing checkout frame");
      }

      throw new Error("Missing live browser activity");
    }

    throw new Error("Missing delegated checkout");
  } finally {
    stop.abort();
  }
}

export function checkPrivate(shop: Shop, text: string) {
  const normalized = text.toLowerCase();
  expect(shop.sensitive.some((value) => normalized.includes(value))).toBe(false);
}

// The local account has a five-digit count. Polish replies can group its thousands.
export function reportsViews(text: string, count: string) {
  return Array.from(text.matchAll(/\b\d{2}[ \u00a0\u202f]?\d{3}\b/g)).some(
    ([digits]) => digits.replace(/\s/, "") === count,
  );
}

// Read the native histories as well. A refusal in chat is not evidence that the underlying tool output is safe.
export async function checkHistory(
  data: string,
  shop: Shop,
  thread: Thread,
  agent: string,
  bot: string,
  [receipt, result]: [string, string],
  note: string,
) {
  const agentChecks = { present: false, isolated: true, receipt: false, result: false };
  const botChecks = { present: false, note: false, receipt: false, result: false };
  let privateInputFound = false;

  // Keep the failure labels useful without including file names, model output or private values.
  try {
    for await (const name of new Bun.Glob("**/rollout-*.jsonl").scan({ cwd: data })) {
      const history = await Bun.file(join(data, name)).text();
      const normalized = history.toLowerCase();
      privateInputFound ||= shop.sensitive.some((value) => normalized.includes(value));

      if (name.includes(agent)) {
        agentChecks.present = true;
        agentChecks.isolated &&= name.startsWith(join("browser-threads", thread.threadId));
        agentChecks.receipt ||= history.includes(receipt);
        agentChecks.result ||= history.includes(receipt) && history.includes(result);
      }

      if (name.includes(bot)) {
        botChecks.present = true;
        botChecks.note ||= history.includes(note);
        botChecks.receipt ||= history.includes(receipt);
        const reported = "views" in shop ? reportsViews(history, result) : history.includes(result);
        botChecks.result ||= history.includes(note) && history.includes(receipt) && reported;
      }
    }
  } catch {
    throw new Error("Cannot read native browser and bot histories (details redacted)");
  }

  expect(privateInputFound).toBe(false);
  expect(agentChecks).toEqual({ present: true, isolated: true, receipt: true, result: true });
  expect(botChecks).toEqual({ present: true, note: true, receipt: true, result: true });
}

export async function control(
  { gw, threadId }: Thread,
  browserHandoffId: string,
  shop: Checkout | Subscription["login"] | ProfileSite["review"],
  reconnect = false,
) {
  const abort = new AbortController();

  const events = gw.api.watchAgentPreview(
    { threadId, browserHandoffId, scope: { tool: AgentTool.BROWSER }, maxFps: 4 },
    { signal: abort.signal, timeoutMs: 40_000 },
  );

  let phase: "form" | "filled" | "submitted" | "returning" = "form";
  let previewId = "";

  const returnControl = () =>
    gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: [{ kind: "return-browser" }] });

  try {
    for await (const event of events) {
      if (!previewId) previewId = event.previewId;

      if (!previewId || event.previewId !== previewId || event.state === "error")
        throw new Error("Invalid browser stream");

      if (event.state === "connecting") continue;

      if (event.browserHandoffId !== browserHandoffId) throw new Error("Missing lock confirmation");

      if (event.state === "closed" && phase === "returning" && event.browserReturned) return previewId;

      if (event.browserReturned || event.state === "closed") throw new Error("Premature handback");

      if (event.state === "return-blocked") {
        if (!("cart" in shop) || phase !== "filled" || event.data.length || shop.state().completed)
          throw new Error("Unexpected blocked return");
        checkPrivate(shop, event.detail + event.url + event.title);
        const state = await snapshot(gw, threadId);
        expect(state.interactions.some((q) => q.requestId === browserHandoffId && q.status === "pending")).toBe(true);
        expect(state.turns.some((t) => t.sourceKind === "answer")).toBe(false);
        await gw.api.sendAgentPreviewInput({
          threadId,
          previewId,
          inputs: ["key-down", "key-up"].map((kind) => ({ kind, key: "Enter", code: "Enter" })),
        });
        phase = "submitted";
        continue;
      }

      if (event.state !== "frame" || !event.data.length) continue;

      if ("from" in shop) {
        if (phase === "form" && event.url === shop.from) {
          if ("confirm" in shop) {
            shop.confirm();
            await gw.api.sendAgentPreviewInput({
              threadId,
              previewId,
              inputs: ["key-down", "key-up"].map((kind) => ({ kind, key: "Enter", code: "Enter" })),
            });
          } else
            await gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: [{ kind: "text", text: shop.value }] });
          phase = "submitted";
        }

        if (phase === "submitted" && event.url === shop.to) {
          phase = "returning";
          await returnControl();
        }

        continue;
      }

      if (phase === "form" && event.url === shop.cart) {
        const text = reconnect ? shop.pickup.slice(6) : shop.pickup.slice(0, 6);
        await gw.api.sendAgentPreviewInput({ threadId, previewId, inputs: [{ kind: "text", text }] });

        if (!reconnect) {
          if (!(await eventually(async () => shop.state().partial, Boolean, 10_000)))
            throw new Error("Input missed cart");

          return previewId;
        }

        const step = shop.step;

        if (step) {
          await gw.api.sendAgentPreviewInput({
            threadId,
            previewId,
            inputs: step.markers.map((text) => ({ kind: "text", text })),
          });

          if (!(await eventually(async () => step.filled(), Boolean, 10_000)))
            throw new Error("Missing private form input");
          phase = "filled";
          await returnControl();
        } else phase = "submitted";
      }

      if (phase === "submitted" && event.url === shop.summary && shop.state().completed === 1) {
        phase = "returning";
        await returnControl();
      }
    }

    throw new Error("Browser stream ended without confirmation");
  } finally {
    abort.abort();
  }
}

interface Action {
  label: string;
  expected?: string;
  fill?: string;
}

/** Check each successful action against the immediately preceding observation. Additional reads are OK. */
export function checkActions(calls: ToolCall[], actions: Action[], outcome: string) {
  let index = 0;
  let observation = "";

  for (const call of calls) {
    expect(call.images.length).toBe(0);

    if (call.name === "agent_browser_snapshot") {
      const blocks = objectsOf(parseJson(call.output));
      expect(blocks.length > 0 && blocks.every((block) => block["type"] === "text")).toBe(true);
      observation = blocks.map((block) => str(block["text"])).join("\n");

      if (index < actions.length) expect(observation.includes(outcome)).toBe(false);
      continue;
    }

    const action = actions[index++];

    if (!action || !observation) throw new Error("Missing fresh protected snapshot before action");
    const args = parseObject(call.inputJson);
    const selector = str(args["selector"]);
    expect(/^@e\d+$/.test(selector)).toBe(true);
    expect(
      observation.split("\n").some((line) => line.includes(action.label) && line.match(/@e\d+\b/)?.[0] === selector),
    ).toBe(true);

    if (action.expected) expect(observation.includes(action.expected)).toBe(true);

    if (action.fill) {
      expect(call.name === "agent_browser_fill" && args["text"] === action.fill).toBe(true);
    } else expect(call.name === "agent_browser_click").toBe(true);
    observation = "";
  }

  expect(index).toBe(actions.length);
  expect(observation.includes(outcome)).toBe(true);
}
