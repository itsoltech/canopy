import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { AgentPreviewCommandSchema, type AgentPreviewCommand, type AgentPreviewEvent } from "@canopy/contracts";
import { AGENT_PREVIEW_STREAM_CAPABILITY } from "@canopy/domain/release/protocol";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";

type Receive = (event?: AgentPreviewEvent) => void;

interface Watch {
  receive: Receive;
  deadline?: Timer;
  commands?: AsyncChannel<AgentPreviewCommand>;
}

/** Owned by one authenticated Connect. Start and stop stay on that link, never the pixels of a negotiated watch. */
export class PreviewWatches {
  readonly streamId: string;
  readonly #watches = new Map<string, Watch>();

  constructor(capabilities: readonly string[]) {
    this.streamId = capabilities.includes(AGENT_PREVIEW_STREAM_CAPABILITY) ? crypto.randomUUID() : "";
  }

  get size() {
    return this.#watches.size;
  }

  set(id: string, receive: Receive) {
    const watch: Watch = { receive };
    this.#watches.set(id, watch);

    if (this.streamId) watch.deadline = setTimeout(() => this.#lost(id, watch), 10_000);
  }

  delete(id: string) {
    const watch = this.#watches.get(id);
    this.#watches.delete(id);
    clearTimeout(watch?.deadline);
    watch?.commands?.discard();
  }

  #lost(id: string, watch: Watch) {
    if (this.#watches.get(id) !== watch) return;
    this.delete(id);
    watch.receive();
  }

  close() {
    for (const [id, watch] of this.#watches) this.#lost(id, watch);
  }

  inline(event: AgentPreviewEvent) {
    if (!this.streamId) this.#watches.get(event.previewId)?.receive(event);
  }

  route(command: MessageInitShape<typeof AgentPreviewCommandSchema>) {
    const kind = command.kind;

    if (!this.streamId || (kind?.case !== "ack" && kind?.case !== "input")) return false;
    const id = kind.value.previewId ?? "";
    const watch = this.#watches.get(id);

    // Heartbeats can precede the attachment. The initial ACK below opens capture.
    if (!watch?.commands && kind.case === "ack" && !kind.value.frameId) return true;

    if (!watch?.commands?.push(create(AgentPreviewCommandSchema, command))) {
      if (watch) this.#lost(id, watch);
      throw new ConnectError("Preview stream unavailable", Code.Unavailable);
    }

    return true;
  }

  async *serve(events: AsyncIterable<AgentPreviewEvent>, ctx: HandlerContext) {
    const id = ctx.requestHeader.get("canopy-preview-id") ?? "";
    const watch = this.#watches.get(id);

    if (!this.streamId || ctx.requestHeader.get("canopy-preview-stream") !== this.streamId || !watch || watch.commands)
      throw new ConnectError("Preview stream unavailable", Code.FailedPrecondition);

    clearTimeout(watch.deadline);

    const commands = new AsyncChannel<AgentPreviewCommand>({
      maxItems: 32,
      overflow: () => new ConnectError("Preview input stalled", Code.ResourceExhausted),
    });

    watch.commands = commands;
    const lost = () => this.#lost(id, watch);
    ctx.signal.addEventListener("abort", lost, { once: true });

    try {
      if (ctx.signal.aborted) return;
      void this.#receive(id, watch, events).catch(lost);
      yield create(AgentPreviewCommandSchema, { kind: { case: "ack", value: { previewId: id } } });
      yield* commands;
    } finally {
      ctx.signal.removeEventListener("abort", lost);
      lost();
    }
  }

  async #receive(id: string, watch: Watch, events: AsyncIterable<AgentPreviewEvent>) {
    for await (const event of events) {
      if (this.#watches.get(id) !== watch) return;

      if (event.previewId !== id) break;
      watch.receive(event);

      // The owner drains the terminal event, including any asynchronous handoff, before closing its watch.
      if (event.state === "closed" || event.state === "error") return;
    }

    this.#lost(id, watch);
  }
}
