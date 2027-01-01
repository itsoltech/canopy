import { Provider, type bots } from "@canopy/contracts";
import { Invalid } from "../store/errors.ts";
import type { BotsRuntime, BotRuntimeOptions } from "./runtime.ts";
import type { BotTurn } from "./types.ts";

interface VoiceCall {
  workerId: string;
  sessionId: string;
  signal: AbortSignal;
  abort?: AbortController;
}

/** Only the process that accepted this call can launch it. Recovery settles the durable turn instead. */
export class BotVoice {
  readonly #calls = new Map<string, VoiceCall>();

  constructor(
    readonly runtime: BotsRuntime,
    readonly options: BotRuntimeOptions,
  ) {}

  async worker(botId: string): Promise<string> {
    return (await this.destination(botId, false)).workerId;
  }

  async destination(botId: string, discord: boolean) {
    if (
      this.runtime.stopping ||
      this.options.draining?.() ||
      !this.options.voiceWorker ||
      this.options.model ||
      !this.options.harness
    )
      throw new Invalid("Bot voice is unavailable.");

    const config = await this.runtime.run((s) => s.voiceConfig(this.options.userId, botId));

    return { workerId: await this.options.voiceWorker(config, discord), config };
  }

  async start(botId: string, workerId: string, sessionId: string, signal: AbortSignal) {
    signal.throwIfAborted();

    if (!sessionId || !workerId || (await this.worker(botId)) !== workerId)
      throw new Invalid("The bot’s worker changed. Start the call again.");
    signal.throwIfAborted();

    const id = Bun.randomUUIDv7();
    const call: VoiceCall = { workerId, sessionId, signal };

    // Register before commit so even a concurrent queue tick sees the call.
    this.#calls.set(id, call);
    signal.addEventListener(
      "abort",
      () => {
        this.#calls.delete(id);
        call.abort?.abort();
      },
      { once: true },
    );

    try {
      await this.runtime.run((s) => s.enqueueVoice(this.options.userId, botId, workerId, id, signal));
    } catch (error) {
      this.#calls.delete(id);
      throw error;
    }

    this.runtime.dispatchInput();
  }

  claim(turn: BotTurn, abort: AbortController) {
    const call = this.#calls.get(turn.id);

    if (!call || call.abort || call.signal.aborted) throw new Invalid("This call has ended.");
    call.abort = abort;

    return call;
  }

  release(id: string) {
    this.#calls.delete(id);
  }

  live(id: string, worker: string, session: string) {
    const call = this.#calls.get(id);

    return call?.workerId === worker && call.sessionId === session && !!call.abort && !call.abort.signal.aborted;
  }
}

export function voiceConfiguration(config: bots.BotConfiguration, call: VoiceCall, owner: boolean) {
  if (!owner || config.provider !== Provider.CODEX || (config.workerId && config.workerId !== call.workerId))
    throw new Invalid("The bot configuration changed. Start the call again.");

  return { ...config, workerId: call.workerId };
}
