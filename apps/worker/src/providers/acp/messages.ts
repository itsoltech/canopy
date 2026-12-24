import { clone, create } from "@bufbuild/protobuf";
import type { SessionUpdate } from "@canopy/acp";
import { ItemDeltaField, ItemSchema, ItemStatus, type Item } from "@canopy/contracts";
import type { ThreadEventInit } from "../../journal/index.ts";

/** v1 anonymous chunks form contiguous messages. v2 upserts and chunks may interleave by message ID. */
export class AcpMessages {
  readonly #named = new Map<string, Item>();
  #contiguous: { item: Item; messageId: string | undefined } | undefined;
  #lastAgentMessage: Item | undefined;
  #replyItem: Item | undefined;
  #sequence = 0;

  constructor(
    readonly turnId: string,
    readonly provider: string,
  ) {}

  get lastAgentMessage() {
    const content = this.#lastAgentMessage?.content;

    return content?.case === "agentMessage" ? content.value.text : "";
  }

  update(update: SessionUpdate): ThreadEventInit[] | undefined {
    const { turnId } = this;
    let snapshot: boolean;
    let text: string | undefined;

    switch (update.sessionUpdate) {
      case "agent_message":
      case "agent_thought":
        snapshot = true;

        if (update.content !== undefined)
          text = update.content?.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("") ?? "";
        break;
      case "agent_message_chunk":
      case "agent_thought_chunk":
        if (update.content.type !== "text") return [{ turnId, rawJson: JSON.stringify(update) }];
        snapshot = false;
        text = update.content.text;
        break;
      case "tool_call":
      case "tool_call_update":
      case "tool_call_content_chunk":
        this.#replyItem = undefined;

        return undefined;
      default:
        // The worker already journals the original user input. Echoes can contain its private prompt instructions.
        return undefined;
    }

    const rawJson = JSON.stringify(update);

    const kind =
      update.sessionUpdate === "agent_thought" || update.sessionUpdate === "agent_thought_chunk"
        ? "reasoning"
        : "agentMessage";

    const events: ThreadEventInit[] = [];
    const { messageId } = update;
    // agy sends IDs on sequential v1 thoughts. Only adjacent chunks with the same ID belong together.
    const sequentialThoughts = this.provider === "antigravity";

    const key =
      messageId === undefined || (sequentialThoughts && kind === "reasoning")
        ? undefined
        : JSON.stringify([kind, messageId]);

    const current = this.#contiguous;

    if (
      current &&
      (key === undefined || (sequentialThoughts && current.item.content.case === "reasoning")) &&
      (current.item.content.case !== kind || current.messageId !== messageId)
    )
      events.push(...this.flush());

    let item = key === undefined ? this.#contiguous?.item : this.#named.get(key);

    if (!item) {
      item = create(ItemSchema, {
        itemId: `${turnId}:${this.provider}:${++this.#sequence}`,
        status: ItemStatus.IN_PROGRESS,
        content: kind === "reasoning" ? { case: "reasoning", value: {} } : { case: "agentMessage", value: {} },
      });

      if (key === undefined) this.#contiguous = { item, messageId };
      else this.#named.set(key, item);

      if (!snapshot)
        events.push({ turnId, rawJson, body: { case: "itemStarted", value: { item: clone(ItemSchema, item) } } });
    }

    if (item.content.case !== "reasoning" && item.content.case !== "agentMessage") return [{ turnId, rawJson }];

    if (item.content.case === "agentMessage") {
      this.#lastAgentMessage = item;

      if (text !== undefined) this.#replyItem = item;
    } else this.#replyItem = undefined;

    if (snapshot) {
      if (text !== undefined) item.content.value.text = text;
      events.push({ turnId, rawJson, body: { case: "itemStarted", value: { item: clone(ItemSchema, item) } } });
    } else if (text !== undefined) {
      item.content.value.text += text;
      events.push({
        turnId,
        rawJson,
        body: {
          case: "itemDelta",
          value: { itemId: item.itemId, field: ItemDeltaField.TEXT, chunk: text },
        },
      });
    }

    return events;
  }

  flush(status = ItemStatus.COMPLETED): ThreadEventInit[] {
    if (!this.#contiguous) return [];
    const { item } = this.#contiguous;
    this.#contiguous = undefined;
    item.status = status;

    return [{ turnId: this.turnId, body: { case: "itemCompleted", value: { item } } }];
  }

  finish(status: ItemStatus, markReply = false): ThreadEventInit[] {
    // At ACP end_turn the last message update after tool work owns the reply. Named items can finish out of order.
    if (markReply && this.#replyItem?.content.case === "agentMessage")
      this.#replyItem.content.value.phase = "final_answer";

    const events = this.flush(status);

    for (const item of this.#named.values()) {
      item.status = status;
      events.push({ turnId: this.turnId, body: { case: "itemCompleted", value: { item } } });
    }

    if (markReply && !this.#replyItem)
      events.push({
        turnId: this.turnId,
        body: {
          case: "itemCompleted",
          value: {
            item: {
              itemId: `${this.turnId}:result`,
              status,
              content: { case: "agentMessage", value: { text: "", phase: "final_answer" } },
            },
          },
        },
      });

    this.#named.clear();

    return events;
  }
}
