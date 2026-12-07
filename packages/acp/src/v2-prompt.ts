import { AcpError, EventStream } from "./event-stream.ts";
import type { ExchangeFn } from "./v1-prompt.ts";
import type { PromptEvent, SteerResult, ToolCall, WireObject, WireValue } from "./types.ts";
import { object, string } from "./wire.ts";

/** A prompt submission and foreground work settle independently, in either wire order. */
export class V2Prompt extends EventStream {
  readonly tools = new Map<string, ToolCall>();
  readonly #deadline: ReturnType<typeof setTimeout> | undefined;
  #accepted: "current" | "early-preview" | undefined;
  #pendingSteers = 0;
  #active = false;
  #cancelling = false;
  #idle: WireObject | undefined;
  #steerQueue: Promise<void> = Promise.resolve();

  constructor(
    limit: number,
    fail: (error: Error) => void,
    timeoutMs: number | undefined,
    readonly remoteError: (error: WireValue) => Error,
  ) {
    super(limit, fail);

    // When an explicit turn deadline is set, keep it armed past acceptance through idle.
    if (timeoutMs !== undefined)
      this.#deadline = setTimeout(() => fail(new AcpError("ACP session/prompt timed out waiting for idle")), timeoutMs);
  }

  /** The idle transition can precede the prompt response. Subsequent session activity belongs to other work. */
  get foregroundEnded(): boolean {
    return this.#pendingSteers === 0 && this.#active && this.#idle !== undefined;
  }

  markCancelling(): void {
    this.#cancelling = true;
  }

  accept(value: WireValue | undefined): void {
    const result = object(value, "prompt acknowledgement");

    // alpha.3 acknowledged with an empty object. beta.4 adds the inserted message ID.
    if (result["messageId"] === undefined) this.#accepted = "early-preview";
    else {
      string(result["messageId"], "prompt messageId");
      this.#accepted = "current";
    }

    this.#finish();
  }

  steer(exchange: ExchangeFn, params: WireObject, steerId: string, timeoutMs: number | null): Promise<SteerResult> {
    const run = async (): Promise<SteerResult> => {
      if (this.done || this.#cancelling || this.foregroundEnded)
        return { outcome: "not_running", reason: "the turn ended before the message could join it" };
      this.#pendingSteers++;
      let settled = false;

      const settle = () => {
        if (settled) return;
        settled = true;
        this.#pendingSteers = Math.max(0, this.#pendingSteers - 1);
      };

      try {
        return await exchange(
          "session/prompt",
          params,
          (value): SteerResult => {
            const result = object(value, "prompt acknowledgement");

            const messageId =
              result["messageId"] === undefined ? undefined : string(result["messageId"], "prompt messageId");

            settle();

            if (this.done || this.#cancelling)
              return { outcome: "not_running", reason: "the turn ended before the message could join it" };
            this.push({ type: "steered", steerId, ...(messageId !== undefined && { messageId }) });

            // If foreground work went idle while the agent held this prompt, wait for the new work cycle.
            if (this.#idle !== undefined) {
              this.#idle = undefined;
              this.#active = false;
            }

            this.#finish();

            return { outcome: "accepted", ...(messageId !== undefined && { messageId }) };
          },
          timeoutMs,
        );
      } catch (cause) {
        settle();
        this.#finish();

        if (cause instanceof AcpError && cause.code === -32800)
          return { outcome: "not_running", reason: "the turn ended before the message could join it" };

        return { outcome: "rejected", reason: cause instanceof Error ? cause.message : String(cause) };
      }
    };

    const result = this.#steerQueue.then(run, run);
    this.#steerQueue = result.then(
      () => undefined,
      () => undefined,
    );

    return result;
  }

  state(update: WireObject): void {
    switch (update["state"]) {
      case "running":
      case "requires_action":
        this.#started();

        return;
      case "idle":
        this.#idle ??= update;
        this.#finish();
    }
  }

  #started(): void {
    if (!this.#active) this.#idle = undefined; // discard a repeated setup/previous idle snapshot
    this.#active = true;
  }

  override push(event: PromptEvent): void {
    // Early preview agents may stream the answer without a separate running notification.
    if (event.type === "update") {
      switch (event.update.sessionUpdate) {
        case "agent_message":
        case "agent_message_chunk":
        case "agent_thought":
        case "agent_thought_chunk":
          this.#started();
      }
    }

    super.push(event);
  }

  #finish(): void {
    const idle = this.#idle;

    if (
      this.done ||
      this.#pendingSteers > 0 ||
      !this.#accepted ||
      !idle ||
      (!this.#active && this.#accepted === "current")
    )
      return;
    const reason = idle["stopReason"] == null ? "unknown" : string(idle["stopReason"], "stopReason");

    if (reason === "error") {
      this.end(idle["error"] ? this.remoteError(idle["error"]) : new AcpError("ACP agent reported a prompt failure"));

      return;
    }

    this.push({ type: "complete", stopReason: reason, ...(idle["usage"] != null && { usage: idle["usage"] }) });
    this.end();
  }

  override end(error?: Error): void {
    if (this.#deadline) clearTimeout(this.#deadline);
    super.end(error);
  }
}
