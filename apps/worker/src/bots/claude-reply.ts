import { ItemStatus } from "@canopy/contracts";
import type { ThreadEventInit } from "../journal/index.ts";
import type { BotHarnessContext } from "./types.ts";

/** Match streamed text blocks by their mapped item ID. The SDK's successful result supplies the terminal text. */
export class ClaudeBotReply {
  readonly #open = new Set<string>();
  #lastId: string;
  #finalText: string | undefined;

  constructor(readonly ctx: BotHarnessContext) {
    this.#lastId = `${ctx.input.turnId}:result`;
  }

  async project(events: readonly ThreadEventInit[]) {
    for (const event of events) {
      const body = event.body;

      if (body?.case === "itemStarted" || body?.case === "itemCompleted") {
        const item = body.value.item;

        if (!item?.itemId || item.parentItemId || item.content?.case !== "agentMessage") continue;

        if (body.case === "itemStarted") this.#open.add(item.itemId);
        else {
          this.#open.delete(item.itemId);
          this.#lastId = item.itemId;
          this.#finalText = item.content.value.phase === "final_answer" ? item.content.value.text : undefined;
          await this.ctx.record(event);
        }
      } else if (body?.case === "itemDelta" && this.#open.has(body.value.itemId!)) await this.ctx.record(event);
    }
  }

  async finish(text: string) {
    if (text === this.#finalText) return;
    await this.ctx.record({
      body: {
        case: "itemCompleted",
        value: {
          item: {
            itemId: this.#lastId,
            status: ItemStatus.COMPLETED,
            content: { case: "agentMessage", value: { text, phase: "final_answer" } },
          },
        },
      },
    });
  }
}
