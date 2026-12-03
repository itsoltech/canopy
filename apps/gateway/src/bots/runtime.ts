import { runDatabase } from "../database-runner.ts";
import { botModelContext, botModelReply, endSupersededTrigger, TriggerSuperseded } from "./runtime-reply.ts";
import { create } from "@bufbuild/protobuf";
import { bots, type ui } from "@canopy/contracts";
import { BotHistoryChanged } from "./harness-admission.ts";
import { classifyFailure, ProviderFailure, safeFailureDetail, type JsonObject } from "@canopy/domain";
import { botApprovalContext } from "./approval-context.ts";
import { Effect, Schema } from "effect";
import type { CoreRuntime } from "../core/core.ts";
import { Invalid, NotFound } from "../store/store.ts";
import { splitId } from "@canopy/domain/computers";
import { runHandoff } from "./runtime-handoff.ts";
import { botView, BotStore } from "./store.ts";
import type { BotModel, BotSteerDelivery, BotTurn, ModelInput, StoredCall, ToolResult, ToolSpec } from "./types.ts";
import type { PreparedBotTool } from "./types.ts";
import type { ConnectorsRuntime } from "../connectors/runtime.ts";
import { runToolCall, turnInstructions, WAITING } from "./turn-steps.ts";
import { HarnessTools } from "./harness-tools.ts";
import { externalInstructions } from "./external-instructions.ts";
import { watchConversation } from "./watch-conversation.ts";

/** Model implementations are pluggable; whatever they return becomes stored JSON only as an object. */
const toolArguments = Schema.decodeUnknownSync(Schema.JsonObject);

export interface BotRuntimeOptions {
  runtime: CoreRuntime;
  userId: string;
  connectors: ConnectorsRuntime;
  model?: BotModel;
  harness?: BotModel;
  deliverInterrupt?: (workerId: string) => Promise<void>;
  deliverSteer?: (input: BotSteerDelivery) => Promise<boolean>;
  settingsChanged?: (settings: ui.UserSettings) => void;
  now?: () => Date;
  platform: (turn: BotTurn, call: StoredCall) => Promise<ToolResult>;
  replayPlatform?: (turn: BotTurn, call: StoredCall) => Promise<ToolResult>;
  describeTool?: (tool: ToolSpec, args: JsonObject) => Promise<string>;
  /** Validates a call before an approval card exists; returns the card's wording when the tool has its own. */
  prepareTool?: (turn: BotTurn, call: StoredCall) => Promise<PreparedBotTool | undefined>;
  log?: (message: string) => void;
  draining?: () => boolean;
  linkedTick?: () => Promise<void>;
  answerThreadApproval?: (request: bots.AnswerBotApprovalRequest) => Promise<bots.BotApproval | undefined>;
  linkedThreadApprovals?: (botId: string) => Promise<bots.BotApproval[]>;
}

/** The gateway database is the queue and event source; this object only owns cancellable inference. */
export class BotsRuntime {
  readonly #options: BotRuntimeOptions;
  readonly #model: BotModel;
  readonly harnessTools: HarnessTools;
  readonly #active = new Map<string, { turn: BotTurn; abort: AbortController; done: Promise<void> }>();
  readonly #waiting = new Set<string>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #ticking = false;
  #tickDone: Promise<void> = Promise.resolve();
  #shutdown = new AbortController();
  readonly #summaries = new Set<Promise<string>>();
  #pollAt = 0;
  #wakeAgain = false;
  constructor(options: BotRuntimeOptions) {
    this.#options = options;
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
    return !this.#ticking && !this.#active.size && !this.#summaries.size;
  }
  get stopping(): boolean {
    return this.#shutdown.signal.aborted;
  }
  runSummary(run: (shutdown: AbortSignal) => Promise<string>) {
    const job = run(this.#shutdown.signal);
    this.#summaries.add(job);

    return job.finally(() => this.#summaries.delete(job));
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
      if (this.#ticking) return;
      void this.tick(false).catch(() => this.#options.log?.("bots: queue tick failed"));
    }, intervalMs);
    this.#timer.unref();
  }
  async stop(): Promise<void> {
    this.#shutdown.abort();

    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#tickDone;
    const active = [...this.#active.values()];

    for (const task of active) task.abort.abort();
    await Promise.all([...active.map((a) => a.done), Promise.allSettled(this.#summaries)]);
  }
  async tick(wake = true): Promise<void> {
    if (this.stopping) return;

    if (this.#ticking) {
      this.#wakeAgain = true;

      return;
    }

    this.#ticking = true;
    const started = performance.now();
    const tickDone = Promise.withResolvers<void>();
    this.#tickDone = tickDone.promise;

    try {
      await this.#options.linkedTick?.();

      if (!wake && started < this.#pollAt) return;
      const state = await this.run((s) => s.poll(this.#options.userId, this.now()));
      this.#pollAt = state.configured || this.#active.size ? 0 : started + 5000;

      if (!state.ready) return;
      await this.run((s) => s.deliver(this.#options.userId));
      await this.run((s) => s.deliverRoutines(this.#options.userId, this.now()));

      while (this.#active.size - this.#waiting.size < 4 && !this.stopping && !this.#options.draining?.()) {
        const turn = await this.run((s) => s.claim(this.#options.userId, this.now()));

        if (!turn) break;
        const lease = turn.lease_token!;
        const abort = new AbortController();

        const done = this.#execute(turn, abort)
          .catch(() => this.#options.log?.("bots: turn could not be settled; lease recovery will resume it"))
          .finally(() => {
            this.#active.delete(lease);
            this.#waiting.delete(turn.id);
          });

        this.#active.set(lease, { turn, abort, done });
      }
    } finally {
      this.#ticking = false;
      tickDone.resolve();

      if (this.#wakeAgain) {
        this.#wakeAgain = false;
        this.#pollAt = 0;
        void this.tick().catch(() => this.#options.log?.("bots: queue wake failed"));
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

      const { input, guidance, messages } = await botModelContext(this, this.#options, turn, abort);
      const config = input.configuration;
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

        const reply = await this.#reply(turn.bot_id, {
          ...input,
          // A snapshot: model implementations may keep their input, and the loop appends to its own list.
          messages: [...messages],
          instructions: [
            turn.conversation_id
              ? `You are ${config.name}.\n${config.instructions}\n\n${externalInstructions(await this.run((s) => s.conversationContext(turn)))}\n\n${botApprovalContext(config)} Current time: ${this.now().toISOString()}. Web access is ${config.webAccess === false ? "disabled" : "enabled"}. Conversation files are ${config.files === false ? "disabled" : "enabled"}.`
              : await turnInstructions(step, turn, config, () => this.now(), input.isolatedInput),
            guidance,
          ]
            .filter(Boolean)
            .join("\n\n"),
        });

        if (reply.calls.length > 32 || reply.text.length > 100_000)
          throw new Error("Model response exceeds bot limits");

        // Canonical ids survive a restart and do not depend on a provider reusing call ids.
        const calls = reply.calls.map((c) => ({
          id: `call_${Bun.randomUUIDv7().replaceAll("-", "")}`,
          name: c.name,
          arguments: toolArguments(c.arguments),
        }));

        messages.push({ role: "assistant", text: reply.text, calls });
        await this.run((s) => s.checkpoint(turn, messages));
      }
    } catch (error) {
      if (abort.signal.aborted && this.stopping) await this.run((s) => s.release(turn));
      else if (error instanceof BotHistoryChanged) await this.run((s) => s.refreshBotHistory(turn));
      else if (error instanceof TriggerSuperseded) await endSupersededTrigger(this, turn, error);
      else if (turn.handoff_configuration) throw error;
      else {
        const known =
          error instanceof Error &&
          (error instanceof ProviderFailure || /limit reached|incomplete response/.test(error.message))
            ? error
            : undefined;

        const errorCode = classifyFailure(known?.message ?? "", error instanceof ProviderFailure ? error.code : "");
        const errorSource = error instanceof ProviderFailure ? error.source : "platform";

        // The stored reason is shown in the chat; logs contain only closed diagnostic categories.
        if (!abort.signal.aborted) this.#options.log?.(`bots: turn failed source ${errorSource} class ${errorCode}`);
        await this.run((s) =>
          s.finish(
            turn,
            abort.signal.aborted ? "interrupted" : "failed",
            known ? safeFailureDetail(known.message) : "Bot could not finish this turn",
            errorCode,
            errorSource,
          ),
        ).catch(() => undefined);
      }
    } finally {
      clearInterval(heartbeat);

      if (deadline) clearTimeout(deadline);
    }
  }

  async create({ configuration, clientRequestId }: bots.CreateBotRequest) {
    if (!configuration) throw new Invalid("configuration is required");

    return this.run((s) => s.save(this.#options.userId, configuration, { requestId: clientRequestId }));
  }
  async update({ configuration, botId, projectScope }: bots.UpdateBotRequest) {
    if (!configuration) throw new Invalid("configuration is required");

    const result = await this.run((s) => s.save(this.#options.userId, configuration, { id: botId, projectScope }));

    if (this.#timer) void this.tick().catch(() => undefined);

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
    this.#stopBot(id, workers);

    if (settings) this.#options.settingsChanged?.(settings);
  }
  async archive(id: string, archived: boolean) {
    const { bot, workers, settings } = await this.run((s) => s.archive(this.#options.userId, id, archived));

    if (archived) this.#stopBot(id, workers);
    else if (this.#timer) void this.tick().catch(() => undefined);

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
    const deliver = this.#options.deliverSteer;

    if (deliver && steer)
      void deliver(steer)
        .then(async (accepted) => {
          if (!accepted) await this.run((s) => s.rejectChatSteer(steer));
        })
        .catch(() => this.#options.log?.("bots: live update delivery is unconfirmed"));
    void this.tick().catch(() => undefined);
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
  async interrupt(id: string) {
    const stopped = await this.run((s) => s.interrupt(this.#options.userId, id));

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
      (checkpoint) =>
        this.run((s) => s.conversation(this.#options.userId, id, checkpoint, history?.pageSize, history?.beforeSeq)),
      async () => (await this.#options.linkedThreadApprovals?.(id)) ?? [],
      signal,
      incremental,
      cursor,
    );
  }
  async retry(id: string) {
    await this.run((s) => s.retry(this.#options.userId, id));
    void this.tick().catch(() => undefined);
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

    if (this.#timer) void this.tick().catch(() => undefined);

    return result;
  }
  deleteRoutine(request: bots.DeleteBotRoutineRequest) {
    return this.run((s) => s.deleteRoutine(this.#options.userId, request.botId, request.routineId));
  }
  cancelReminder(request: bots.CancelBotReminderRequest) {
    return this.run((s) => s.cancelReminder(this.#options.userId, request.botId, request.reminderId));
  }
  async answer(request: bots.AnswerBotApprovalRequest) {
    if (!splitId(request.approvalId).node) {
      const approval = await this.run((s) => s.answer(this.#options.userId, request));

      if (approval) {
        if (this.#timer) void this.tick().catch(() => undefined);

        return approval;
      }
    }

    const thread = await this.#options.answerThreadApproval?.(request);

    if (thread) return thread;

    throw new NotFound("approval not found");
  }
  rules(botId: string) {
    return this.run((s) => s.rules(this.#options.userId, botId));
  }
  pendingThreadApprovals(request: bots.ListThreadApprovalsRequest) {
    return this.run((s) => s.pendingThreadApprovals(this.#options.userId, request));
  }
  deleteRule(request: bots.DeleteBotApprovalRuleRequest) {
    return this.run((s) => s.deleteRule(this.#options.userId, request.botId, request.ruleId));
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
