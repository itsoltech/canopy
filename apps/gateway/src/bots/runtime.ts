import { releaseBotAutomation } from "./automation-cleanup.ts";
import { revokeDesktopRule } from "./desktop-cancellation.ts";
import { backgroundFailure } from "../background-failure.ts";
import type { BotRuntimeOptions } from "./runtime-options.ts";
import { afterDatabaseCommit, detachDatabaseScope, runDatabase } from "../database-runner.ts";
import {
  failBotTurn,
  botModelContext,
  botModelReply,
  endSupersededTrigger,
  TriggerSuperseded,
} from "./runtime-reply.ts";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { BotHistoryChanged } from "./harness-admission.ts";
import { BotVoice, voiceConfiguration } from "./runtime-voice.ts";
import { isVoiceTurn } from "./store-voice.ts";
import { botApprovalContext } from "./approval-context.ts";
import { Effect } from "effect";
import { Invalid, NotFound } from "../store/store.ts";
import { splitId } from "@canopy/domain/computers";
import { runHandoff } from "./runtime-handoff.ts";
import { botView, BotStore } from "./store.ts";
import type { BotModel, BotSteerDelivery, BotTurn, ModelInput } from "./types.ts";
import { checkpointCall, runToolCall, turnInstructions, WAITING } from "./turn-steps.ts";
import { HarnessTools } from "./harness-tools.ts";
import { botToolGuidance, externalInstructions } from "./external-instructions.ts";
import { watchConversation } from "./watch-conversation.ts";

export type { BotRuntimeOptions } from "./runtime-options.ts";

/** The gateway database is the queue and event source; this object only owns cancellable inference. */
export class BotsRuntime {
  readonly #options: BotRuntimeOptions;
  readonly #model: BotModel;
  readonly voice: BotVoice;
  readonly harnessTools: HarnessTools;
  readonly #active = new Map<string, { turn: BotTurn; abort: AbortController; done: Promise<void> }>();
  readonly #waiting = new Set<string>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #tickDone: Promise<void> | undefined;
  #shutdown = new AbortController();
  readonly #generations = new Set<Promise<string>>();
  #pollAt = 0;
  #wakeAgain = false;
  constructor(options: BotRuntimeOptions) {
    this.#options = options;
    this.voice = new BotVoice(this, options);
    this.harnessTools = new HarnessTools(
      options,
      this.run.bind(this),
      (id) => [...this.#active.values()].find((task) => task.turn.id === id),
      (id, waiting) => this.waiting(id, waiting),
      () => this.stopping,
    );
    this.#model =
      options.model ?? options.harness ?? (() => Promise.reject(new Error("Bot worker runtime is unavailable")));
  }
  get #hasCapacity(): boolean {
    return this.#active.size - this.#waiting.size < 4;
  }
  voiceWorker(botId: string): Promise<string> {
    return this.voice.worker(botId);
  }
  async startVoice(botId: string, workerId: string, sessionId: string, signal: AbortSignal): Promise<void> {
    if (!this.#hasCapacity) throw new Invalid("The bot queue is busy.");
    await this.voice.start(botId, workerId, sessionId, AbortSignal.any([signal, this.#shutdown.signal]));
  }
  now(): Date {
    return this.#options.now?.() ?? new Date();
  }
  async #reply(botId: string, input: ModelInput, instanceLabel?: string) {
    return botModelReply(this, this.#model, botId, input, instanceLabel);
  }
  run<A, E>(use: (store: BotStore["Service"]) => Effect.Effect<A, E>): Promise<A> {
    return runDatabase(this.#options.runtime, BotStore.use(use));
  }
  get idle(): boolean {
    return !this.#tickDone && !this.#active.size && !this.#generations.size;
  }
  get stopping(): boolean {
    return this.#shutdown.signal.aborted;
  }
  runGeneration(run: (shutdown: AbortSignal) => Promise<string>) {
    const job = run(this.#shutdown.signal);
    this.#generations.add(job);

    return job.finally(() => this.#generations.delete(job));
  }
  /** Durable waiting turns retain their lease without consuming an inference slot. */
  waiting(turnId: string, waiting: boolean): void {
    if (waiting && [...this.#active.values()].some((task) => task.turn.id === turnId)) this.#waiting.add(turnId);
    else this.#waiting.delete(turnId);
  }
  start(intervalMs = 250): void {
    if (this.stopping) this.#shutdown = new AbortController();
    this.#pollAt = 0;
    this.#timer ??= setInterval(() => {
      if (this.#tickDone) return;
      void detachDatabaseScope(() => this.tick(false)).catch(() => this.#options.log?.("bots: queue tick failed"));
    }, intervalMs);
    this.#timer.unref();
  }
  async stop(): Promise<void> {
    this.#shutdown.abort();

    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#tickDone;
    await this.#options.finishChecks?.drain();
    const active = [...this.#active.values()];

    for (const task of active) task.abort.abort();
    await Promise.all([...active.map((a) => a.done), Promise.allSettled(this.#generations)]);
  }
  async tick(wake = true): Promise<void> {
    if (this.stopping) return;

    if (this.#tickDone) {
      this.#wakeAgain = true;

      return;
    }

    const started = performance.now();
    const tickDone = Promise.withResolvers<void>();
    this.#tickDone = tickDone.promise;

    try {
      if (!this.#options.draining?.()) this.#options.finishChecks?.tick(this.#shutdown.signal);
      await this.#options.linkedTick?.();

      if (!wake && started < this.#pollAt) return;
      // A queued turn alone cannot make progress without a slot. Timed deliveries,
      // watches, rooms and linked work still run while inference is saturated.
      const canClaim = this.#hasCapacity && !this.#options.draining?.();
      const state = await this.run((s) => s.poll(this.#options.userId, this.now(), canClaim));
      this.#pollAt = state.configured || this.#active.size ? 0 : started + 5000;

      await this.#options.roomsTick?.();

      if (!state.ready) return;
      await this.run((s) => s.deliver(this.#options.userId));
      await this.run((s) => s.deliverRoutines(this.#options.userId, this.now()));

      while (this.#hasCapacity && !this.stopping && !this.#options.draining?.()) {
        const turn = await this.run((s) => s.claim(this.#options.userId, this.now()));

        if (!turn) break;
        const lease = turn.lease_token!;
        const abort = new AbortController();

        const done = detachDatabaseScope(() => this.#execute(turn, abort))
          .catch(() => this.#options.log?.("bots: turn could not be settled; lease recovery will resume it"))
          .finally(() => {
            this.#active.delete(lease);
            this.#waiting.delete(turn.id);
          });

        this.#active.set(lease, { turn, abort, done });
      }
    } finally {
      this.#tickDone = undefined;
      tickDone.resolve();

      if (this.#wakeAgain) {
        this.#wakeAgain = false;
        this.#pollAt = 0;
        afterDatabaseCommit(this.#options.runtime, () => {
          void this.tick().catch(() => this.#options.log?.("bots: queue wake failed"));
        });
      }
    }
  }
  async #execute(turn: BotTurn, abort: AbortController): Promise<void> {
    const heartbeat = setInterval(() => {
      void this.run((s) => s.heartbeat(turn)).then(
        (ok) => {
          if (!ok) abort.abort();
        },
        () => abort.abort(),
      );
    }, 5000);

    const deadline =
      this.#options.harness && !this.#options.model
        ? undefined
        : setTimeout(() => abort.abort(new Error("turn deadline exceeded")), 10 * 60_000);

    try {
      if (turn.handoff_configuration) {
        await runHandoff(this, this.#options, this.#reply.bind(this), turn, abort);

        return;
      }

      const voice = isVoiceTurn(turn) ? this.voice.claim(turn, abort) : undefined;
      const { input, guidance, messages } = await botModelContext(this, this.#options, turn, abort);

      if (this.#options.model && input.ownerAccess && (turn.hops || turn.conversation_id))
        await this.run((s) => s.admitModelContext(turn));

      const config = voice ? voiceConfiguration(input.configuration, voice, input.ownerAccess) : input.configuration;
      const step = { options: this.#options, run: this.run.bind(this) };

      for (;;) {
        abort.signal.throwIfAborted();

        if (turn.conversation_id && !(await this.run((s) => s.originEnabled(turn))))
          throw new Invalid("External conversation is unavailable");
        const inputAt = messages.findLastIndex((m) => m.role === "user");
        const assistantAt = messages.findLastIndex((m) => m.role === "assistant");
        const lastAssistant = assistantAt > inputAt ? messages[assistantAt] : undefined;

        if (lastAssistant) {
          for (const requested of lastAssistant.calls ?? []) {
            if (messages.some((m) => m.role === "tool" && m.callId === requested.id)) continue;

            if (turn.conversation_id && !(await this.run((s) => s.originEnabled(turn))))
              throw new Invalid("External conversation is unavailable");
            const result = await runToolCall(step, turn, abort, input.tools, requested);

            if (result === WAITING) return;

            messages.push({ role: "tool", callId: requested.id, text: JSON.stringify(result) });
            await this.run((s) => s.checkpoint(turn, messages));
          }

          if (!lastAssistant.calls?.length) {
            await this.run((s) => s.finish(turn, "completed", lastAssistant.text));

            return;
          }
        }

        if (messages.slice(inputAt + 1).filter((m) => m.role === "assistant").length >= 32)
          throw new Error("Bot tool-round limit reached");
        await this.run((s) => s.status(turn, "Typing…"));

        const conversation = turn.conversation_id ? await this.run((s) => s.conversationContext(turn)) : undefined;

        const reply = await this.#reply(turn.bot_id, {
          ...input,
          configuration: config,
          ...(voice && { voiceSessionId: voice.sessionId }),
          ...(conversation && { conversation }),
          // A snapshot: model implementations may keep their input, and the loop appends to its own list.
          messages: [...messages],
          instructions: [
            turn.conversation_id
              ? `You are ${config.name}.\n${config.instructions}\n\n${externalInstructions(conversation, input.ownerAccess === true)}\n\n${botApprovalContext(config)} Current time: ${this.now().toISOString()}. Web access is ${config.webAccess === false ? "disabled" : "enabled"}. Conversation files are ${config.files === false ? "disabled" : "enabled"}.`
              : await turnInstructions(step, turn, config, () => this.now(), input.isolatedInput),
            botToolGuidance(input.tools, input.sharedConversation, conversation),
            guidance,
          ]
            .filter(Boolean)
            .join("\n\n"),
        });

        if (voice) {
          await this.run((s) => s.finishVoice(turn));

          return;
        }

        if (reply.calls.length > 32 || reply.text.length > 100_000)
          throw new Error("Model response exceeds bot limits");

        const calls = reply.calls.map(checkpointCall);

        messages.push({ role: "assistant", text: reply.text, calls });
        await this.run((s) => s.checkpoint(turn, messages));
      }
    } catch (error) {
      if (isVoiceTurn(turn)) await this.run((s) => s.finishVoice(turn));
      else if (abort.signal.aborted && this.stopping) await this.run((s) => s.release(turn));
      else if (error instanceof BotHistoryChanged) await this.run((s) => s.refreshBotHistory(turn));
      else if (error instanceof TriggerSuperseded) await endSupersededTrigger(this, turn, error);
      else if (turn.handoff_configuration) throw error;
      else await failBotTurn(this, this.#options, turn, abort, error instanceof Error ? error : undefined);
    } finally {
      if (isVoiceTurn(turn)) this.voice.release(turn.id);
      clearInterval(heartbeat);

      if (deadline) clearTimeout(deadline);
      await releaseBotAutomation(this.#options, turn.id).catch(() =>
        this.#options.log?.("bots: session cleanup deferred to worker"),
      );
    }
  }

  async create({ configuration, clientRequestId }: bots.CreateBotRequest) {
    if (!configuration) throw new Invalid("configuration is required");

    const result = await this.run((s) => s.save(this.#options.userId, configuration, { requestId: clientRequestId }));

    if (this.#timer) this.dispatchInput();

    return result;
  }
  async update({ configuration, botId, projectScope }: bots.UpdateBotRequest) {
    if (!configuration) throw new Invalid("configuration is required");

    const result = await this.run((s) => s.save(this.#options.userId, configuration, { id: botId, projectScope }));

    if (this.#timer) this.dispatchInput();

    return result;
  }
  list(includeArchived = false) {
    return this.run((s) => s.list(this.#options.userId, includeArchived));
  }
  async get(id: string) {
    return botView(await this.run((s) => s.owned(this.#options.userId, id)));
  }
  #stopBot(id: string, workers: string[]) {
    for (const task of this.#active.values()) if (task.turn.bot_id === id) task.abort.abort();

    // The worker stops are already durable. A delivery failure is retried by the worker link.
    for (const workerId of workers)
      void this.#options.deliverInterrupt?.(workerId).catch(() => this.#options.log?.("bots: stop delivery deferred"));
  }
  async remove(id: string) {
    const { workers, settings } = await this.run((s) => s.remove(this.#options.userId, id));
    afterDatabaseCommit(this.#options.runtime, () => this.#stopBot(id, workers));

    if (settings) this.#options.settingsChanged?.(settings);
  }
  async archive(id: string, archived: boolean) {
    const { bot, workers, settings } = await this.run((s) => s.archive(this.#options.userId, id, archived));

    if (archived) afterDatabaseCommit(this.#options.runtime, () => this.#stopBot(id, workers));
    else if (this.#timer) this.dispatchInput();

    if (settings) this.#options.settingsChanged?.(settings);

    return bot;
  }
  async send(request: bots.SendBotMessageRequest, attachmentLimits?: import("@canopy/domain").AttachmentLimits) {
    const deliver = this.#options.deliverSteer;

    const input = await this.run((s) =>
      s.submitInput(this.#options.userId, request.botId, request.text, request.clientRequestId, {
        mentions: request.mentions,
        quotes: request.quotes,
        attachmentIds: request.attachmentIds,
        attachmentLimits,
        draftRevision: request.draftRevision,
        steer: !!deliver && !this.#options.model,
      }),
    );

    this.dispatchInput(input.steer);

    return input.id;
  }
  dispatchInput(steer?: BotSteerDelivery) {
    afterDatabaseCommit(this.#options.runtime, () => {
      const deliver = this.#options.deliverSteer;

      if (deliver && steer)
        void deliver(steer)
          .then(async (accepted) => {
            if (!accepted) await this.run((s) => s.rejectChatSteer(steer));
          })
          .catch(() => this.#options.log?.("bots: live update delivery is unconfirmed"));
      void this.tick().catch(backgroundFailure("Could not wake the bot queue", this.#options.log));
    });
  }
  async abortInterrupted() {
    const active = [...this.#active.values()];

    if (!active.length) return;

    const interrupted = await this.run((s) =>
      s.interruptedTurns(
        this.#options.userId,
        active.map((a) => a.turn.id),
      ),
    );

    for (const a of active) if (interrupted.has(a.turn.id)) a.abort.abort();
  }
  async interrupt(id: string, expected?: string) {
    const stopped = await this.run((s) => s.interrupt(this.#options.userId, id, expected));

    for (const task of this.#active.values()) if (task.turn.id === stopped?.turnId) task.abort.abort();

    if (stopped?.workerId) await this.#options.deliverInterrupt?.(stopped.workerId);
  }
  async *watch(
    id: string,
    signal: AbortSignal,
    incremental = false,
    cursor = "",
    history?: bots.WatchBotConversationRequest,
  ): AsyncGenerator<bots.BotConversation> {
    yield* watchConversation(
      async (checkpoint) => {
        const linked = await this.#options.linkedThreadControls?.(id);

        return this.run((s) => s.conversation(this.#options.userId, id, checkpoint, { ...history, linked }));
      },
      signal,
      incremental,
      cursor,
    );
  }
  async retry(id: string) {
    await this.run((s) => s.retry(this.#options.userId, id));
    this.dispatchInput();
  }
  exchangeView(request: bots.ReadBotExchangeRequest) {
    return this.run((s) => s.exchangeView(this.#options.userId, request));
  }
  exchange(id: string) {
    return this.run((s) => s.exchange(this.#options.userId, id));
  }
  markRead(request: bots.MarkBotReadRequest) {
    return this.run((s) => s.markRead(this.#options.userId, request.botId, request.throughSeq));
  }
  async setRoutineEnabled(request: bots.SetBotRoutineEnabledRequest) {
    const result = await this.run((s) =>
      s.updateRoutine(this.#options.userId, request.botId, request.routineId, { enabled: request.enabled }, this.now()),
    );

    if (this.#timer) this.dispatchInput();

    return result;
  }
  deleteRoutine(request: bots.DeleteBotRoutineRequest) {
    return this.run((s) => s.deleteRoutine(this.#options.userId, request.botId, request.routineId));
  }
  cancelReminder(request: bots.CancelBotReminderRequest) {
    return this.run((s) => s.cancelReminder(this.#options.userId, request.botId, request.reminderId));
  }
  async answer(request: bots.AnswerBotApprovalRequest, owner?: string) {
    if (!splitId(request.approvalId).node) {
      const approval = await this.run((s) => s.answer(this.#options.userId, request));

      if (approval) {
        if (this.#timer) this.dispatchInput();

        return approval;
      }
    }

    const thread = await this.#options.answerThreadApproval?.(request, owner);

    if (thread) return thread;

    throw new NotFound("approval not found");
  }
  rules(botId: string) {
    return this.run((s) => s.rules(this.#options.userId, botId));
  }
  async deleteRule(request: bots.DeleteBotApprovalRuleRequest) {
    const rule = await this.run((s) => s.deleteRule(this.#options.userId, request.botId, request.ruleId));

    if (rule) afterDatabaseCommit(this.#options.runtime, () => revokeDesktopRule(this.#options, rule));
  }
  servers() {
    return this.run((s) => s.servers(this.#options.userId));
  }
  saveServer(request: bots.SaveBotMcpServerRequest) {
    return this.run((s) => s.saveServer(this.#options.userId, request));
  }
  deleteServer(id: string) {
    return this.run((s) => s.deleteServer(this.#options.userId, id));
  }
  async testServer(id: string) {
    return (await this.#options.connectors.test(id)).tools.map((t) =>
      create(bots.BotMcpToolSchema, { name: t.remoteName, description: t.description, readOnly: t.readOnly }),
    );
  }
}
