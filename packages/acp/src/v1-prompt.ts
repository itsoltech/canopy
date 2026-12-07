import { AcpError, EventStream } from "./event-stream.ts";
import type { SteerResult, WireObject, WireValue } from "./types.ts";
import { isText, isWireObject, object, string } from "./wire.ts";

interface PromptOutcome {
  readonly stopReason: string;
  readonly raw: WireObject;
}

interface PendingHandover {
  readonly predecessorId: number;
  readonly successorId: number;
  readonly steerId: string;
  successorOutcome?: PromptOutcome;
  resolve(result: SteerResult): void;
}

export type ExchangeFn = <T>(
  method: string,
  params: WireObject,
  read: (value: WireValue | undefined) => T,
  timeoutMs?: number | null,
) => Promise<T>;

function readPromptResult(value: WireValue | undefined): PromptOutcome {
  const response = object(value, "session/prompt result");

  return { raw: response, stopReason: string(response["stopReason"], "stopReason") };
}

/** Tracks one logical ACP v1 turn across optional concurrent session/prompt handovers or _session/steering. */
export class V1Prompt extends EventStream {
  #nextId = 0;
  #ownerId = 0;
  #cancelling = false;
  #pendingExtensions = 0;
  #deferredComplete: PromptOutcome | undefined;
  #handover: PendingHandover | undefined;
  #steerQueue: Promise<void> = Promise.resolve();

  start(exchange: ExchangeFn, params: WireObject, timeoutMs: number | null): void {
    const id = ++this.#nextId;
    this.#ownerId = id;
    void exchange("session/prompt", params, (value) => this.#onResolve(id, readPromptResult(value)), timeoutMs).catch(
      (cause: Error) => this.#onReject(id, cause),
    );
  }

  markCancelling(): void {
    this.#cancelling = true;
  }

  handover(exchange: ExchangeFn, params: WireObject, steerId: string, timeoutMs: number | null): Promise<SteerResult> {
    return this.#serialize(() => this.#handoverNow(exchange, params, steerId, timeoutMs));
  }

  steerExtension(exchange: ExchangeFn, params: WireObject, steerId: string, timeoutMs: number): Promise<SteerResult> {
    return this.#serialize(async () => {
      if (this.done || this.#cancelling || this.#deferredComplete)
        return { outcome: "not_running", reason: "the turn ended before the message could join it" };
      this.#pendingExtensions++;
      let settled = false;

      const settle = () => {
        if (settled) return;
        settled = true;
        this.#pendingExtensions = Math.max(0, this.#pendingExtensions - 1);
      };

      try {
        return await exchange(
          "_session/steering",
          params,
          (value): SteerResult => {
            settle();
            const parsed = readExtensionOutcome(value);

            if (parsed.outcome === "accepted") this.push({ type: "steered", steerId });
            this.#flushDeferred();

            return parsed;
          },
          timeoutMs,
        );
      } catch (cause) {
        settle();
        this.#flushDeferred();
        const message = cause instanceof Error ? cause.message : String(cause);

        if (cause instanceof AcpError && cause.code === -32800)
          return { outcome: "not_running", reason: "the turn ended before the message could join it" };

        return { outcome: "rejected", reason: message };
      }
    });
  }

  #serialize(run: () => Promise<SteerResult>): Promise<SteerResult> {
    const result = this.#steerQueue.then(run, run);
    this.#steerQueue = result.then(
      () => undefined,
      () => undefined,
    );

    return result;
  }

  #handoverNow(
    exchange: ExchangeFn,
    params: WireObject,
    steerId: string,
    timeoutMs: number | null,
  ): Promise<SteerResult> {
    if (this.done || this.#cancelling || this.#ownerId === 0)
      return Promise.resolve({ outcome: "not_running", reason: "the turn ended before the message could join it" });

    const predecessorId = this.#ownerId;
    const successorId = ++this.#nextId;

    return new Promise<SteerResult>((resolve) => {
      this.#handover = { predecessorId, successorId, steerId, resolve };
      void exchange(
        "session/prompt",
        params,
        (value) => this.#onResolve(successorId, readPromptResult(value)),
        timeoutMs,
      ).catch((cause: Error) => this.#onReject(successorId, cause));
    });
  }

  #onResolve(id: number, outcome: PromptOutcome): void {
    const handover = this.#handover;

    if (handover?.predecessorId === id) {
      this.#handover = undefined;

      if (this.#cancelling || outcome.stopReason === "cancelled") {
        handover.resolve({
          outcome: "not_running",
          reason: "the turn was interrupted before the message could join it",
        });
        this.push({ ...outcome.raw, type: "complete", stopReason: outcome.stopReason });
        this.end();

        return;
      }

      this.push({ ...outcome.raw, type: "handoff", stopReason: outcome.stopReason });
      this.push({ type: "steered", steerId: handover.steerId });
      this.#ownerId = handover.successorId;
      handover.resolve({ outcome: "accepted" });

      if (handover.successorOutcome) this.#finishOwner(handover.successorOutcome);

      return;
    }

    if (handover?.successorId === id) {
      handover.successorOutcome = outcome;

      return;
    }

    if (id !== this.#ownerId) return;
    this.#finishOwner(outcome);
  }

  #onReject(id: number, error: Error): void {
    const handover = this.#handover;

    if (handover?.successorId === id) {
      this.#handover = undefined;
      handover.resolve({
        outcome: this.done || this.#cancelling ? "not_running" : "rejected",
        reason: error.message,
      });

      return;
    }

    if (handover?.predecessorId === id) {
      this.#handover = undefined;
      handover.resolve({ outcome: "not_running", reason: error.message });
    }

    if (id === this.#ownerId) this.end(error);
  }

  #finishOwner(outcome: PromptOutcome): void {
    if (this.#pendingExtensions > 0) {
      this.#deferredComplete = outcome;

      return;
    }

    this.push({ ...outcome.raw, type: "complete", stopReason: outcome.stopReason });
    this.end();
  }

  #flushDeferred(): void {
    if (this.#pendingExtensions > 0 || !this.#deferredComplete) return;
    const outcome = this.#deferredComplete;
    this.#deferredComplete = undefined;
    this.push({ ...outcome.raw, type: "complete", stopReason: outcome.stopReason });
    this.end();
  }

  override end(error?: Error): void {
    if (this.#handover) {
      const handover = this.#handover;
      this.#handover = undefined;
      handover.resolve({
        outcome: "not_running",
        reason: error?.message || "the turn ended before the message could join it",
      });
    }

    super.end(error);
  }
}

function readExtensionOutcome(value: WireValue | undefined): SteerResult {
  if (!isWireObject(value)) return { outcome: "accepted" };
  const status = isText(value["status"]) ? value["status"] : isText(value["outcome"]) ? value["outcome"] : undefined;

  if (status === "promptRequired")
    return { outcome: "not_running", reason: "the turn ended before the message could join it" };

  if (status === "failed" || status === "rejected") {
    const detail = isText(value["reason"]) ? value["reason"] : isText(value["message"]) ? value["message"] : "";

    return { outcome: "rejected", reason: detail || "the agent rejected the steer" };
  }

  return { outcome: "accepted" };
}
