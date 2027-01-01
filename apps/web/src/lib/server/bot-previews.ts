import { setTimeout as delay } from "node:timers/promises";
import { retryDelay } from "@canopy/client-state/connection-recovery";
import { bots, ui } from "@canopy/contracts";
import { AsyncChannel } from "@canopy/transport";
import type { Client } from "@connectrpc/connect";
import { watchPreviewActivity, type PreviewActivity } from "@canopy/client-state/thread-preview-activity";
import { encode } from "#lib/shared/wire.ts";
import { transportLoss } from "./gateway-errors.ts";

type Gateway = Pick<Client<typeof ui.GatewayService>, "watchThread">;

type Preview = { turn: bots.BotPreviewTurn; current?: PreviewActivity | undefined };

type Update = { conversation: bots.BotConversation } | Preview;

export function botEvent(update: Update) {
  if ("conversation" in update) return encode(bots.BotConversationSchema, update.conversation);
  const { turn, current } = update;

  return {
    threadId: turn.threadId,
    turnId: turn.turnId,
    ...(current && {
      activity: encode(ui.ThreadAutomationActivitySchema, current.activity),
      admissionId: current.admissionId,
      settled: current.settled,
    }),
  };
}

// A watch starts empty on each connection. Only the exact delegated turn's live
// admissions cross into chat. Thread history and tool payloads stay out of SSE.
async function follow(api: Gateway, turn: bots.BotPreviewTurn, signal: AbortSignal, output: AsyncChannel<Update>) {
  let visible = false;

  try {
    for await (const current of watchPreviewActivity(api, turn, signal)) {
      if (!current && !visible) continue;
      visible = Boolean(current);

      if (!(await output.write({ turn, current }, signal))) break;
    }
  } finally {
    if (visible && !signal.aborted) await output.write({ turn }, signal);
  }
}

// A quiet chat may not get another update for a long time. On transport loss
// ask the live gateway for the current source again.
async function observe(api: Gateway, turn: bots.BotPreviewTurn, signal: AbortSignal, output: AsyncChannel<Update>) {
  for (let attempt = 0; !signal.aborted && !output.closed; attempt++) {
    try {
      await follow(api, turn, signal, output);

      return;
    } catch (cause) {
      if (signal.aborted || !transportLoss(cause)) return;
      await delay(retryDelay(attempt), undefined, { signal }).catch(() => undefined);
    }
  }
}

/** Share the conversation connection with at most four live thread watches. */
export async function* botEvents(
  api: Gateway,
  conversations: AsyncIterable<bots.BotConversation>,
  signal: AbortSignal,
): AsyncGenerator<Update> {
  const output = new AsyncChannel<Update>({ maxItems: 8, overflow: () => new Error("Chat stream stalled") });
  const watches = new Map<string, { turnId: string; stop: AbortController }>();

  const close = () => {
    for (const watch of watches.values()) watch.stop.abort();
    watches.clear();
    output.close();
  };

  async function pump() {
    for await (const conversation of conversations) {
      if (signal.aborted || output.closed) break;
      const turns = conversation.previewTurns.filter((turn) => turn.threadId).slice(0, 4);

      for (const [id, watch] of watches) {
        if (turns.some((t) => t.threadId === id && t.turnId === watch.turnId)) continue;
        watch.stop.abort();
        watches.delete(id);
      }

      if (!(await output.write({ conversation }, signal))) break;

      for (const turn of turns) {
        if (signal.aborted || output.closed || watches.has(turn.threadId)) continue;
        const stop = new AbortController();
        watches.set(turn.threadId, { turnId: turn.turnId, stop });
        // Failure of one remote watch must never break the chat or the other previews.
        void observe(api, turn, stop.signal, output).finally(() => {
          if (watches.get(turn.threadId)?.stop === stop) watches.delete(turn.threadId);
        });
      }
    }
  }

  signal.addEventListener("abort", close, { once: true });
  void pump().then(close, (cause: unknown) => output.close(cause));

  try {
    yield* output;
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}
