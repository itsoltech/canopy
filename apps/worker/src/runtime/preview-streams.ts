import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  AgentPreviewCommandSchema,
  AgentPreviewEventSchema,
  type AgentPreviewCommand,
  type AgentPreviewEvent,
} from "@canopy/contracts";
import { AsyncChannel } from "@canopy/transport";
import { MAX_FRAME_BYTES } from "../agent-preview/types.ts";
import type { GatewayLink } from "../gateway-link/link.ts";

interface Stream {
  threadId: string;
  events: AsyncChannel<AgentPreviewEvent>;
  controller: AbortController;
  ready: boolean;
}

/** One bounded RPC per viewer. A failed attachment or transport must never put pixels back on Connect. */
export class PreviewStreams {
  readonly #streams = new Map<string, Stream>();

  constructor(
    readonly open: NonNullable<GatewayLink["previewStream"]>,
    readonly dispatch: (command: AgentPreviewCommand) => void,
  ) {}

  send(event: MessageInitShape<typeof AgentPreviewEventSchema>) {
    const id = event.previewId ?? "";
    const stream = this.#streams.get(id);

    if (stream && !stream.events.push(create(AgentPreviewEventSchema, event))) this.#stop(id, stream);
  }

  accept(command: AgentPreviewCommand) {
    const { kind } = command;

    if (kind.case === "stop") {
      const stream = this.#streams.get(kind.value.previewId);

      if (stream) this.#stop(kind.value.previewId, stream);
    }

    if (kind.case !== "start") return;
    const { previewId, threadId } = kind.value;

    if (this.#streams.size >= 4 || this.#streams.has(previewId)) return;

    const stream = {
      threadId,
      controller: new AbortController(),
      ready: false,
      events: new AsyncChannel<AgentPreviewEvent>({
        maxItems: 8,
        maxBytes: MAX_FRAME_BYTES + 8 * 32 * 1024,
        sizeOf: (event) => event.data.byteLength + 32 * 1024,
        overflow: () => new Error("Preview stream stalled"),
      }),
    };

    this.#streams.set(previewId, stream);
    void this.#run(previewId, stream, command);
  }

  async #run(id: string, stream: Stream, start: AgentPreviewCommand) {
    const deadline = setTimeout(() => this.#stop(id, stream), 10_000);

    try {
      for await (const command of this.open(id, stream.events, stream.controller.signal)) {
        const { kind } = command;

        if (this.#streams.get(id) !== stream || !kind.case || kind.value.previewId !== id) return;

        if (!stream.ready) {
          if (kind.case !== "ack" || kind.value.frameId !== 0n) return;
          clearTimeout(deadline);
          stream.ready = true;
          this.dispatch(start);
        } else if (kind.case === "input" || kind.case === "ack") this.dispatch(command);
        else return;
      }
    } catch {
      // The gateway closes this viewer independently of the link and all other previews.
    } finally {
      clearTimeout(deadline);
      this.#stop(id, stream);
    }
  }

  #stop(id: string, stream: Stream) {
    if (this.#streams.get(id) !== stream) return;
    this.#streams.delete(id);
    stream.events.discard();
    stream.controller.abort();

    if (stream.ready)
      this.dispatch(create(AgentPreviewCommandSchema, { kind: { case: "stop", value: { previewId: id } } }));
  }

  cancelOpening(threadId: string) {
    for (const [id, stream] of this.#streams) {
      if (stream.threadId === threadId && !stream.ready) this.#stop(id, stream);
    }
  }

  close() {
    for (const [id, stream] of this.#streams) this.#stop(id, stream);
  }
}
