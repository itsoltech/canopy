import { ensureScratchDirectory } from "./scratch.ts";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  AdvisorReviewDeliverySchema,
  PermissionMode,
  Provider,
  type Command,
  type ThreadSpec,
  type StartTurn,
} from "@canopy/contracts";
import { browserUnavailable, requireBrowserBinding, threadGroup } from "./browser-only.ts";
import { browserTextOnly, isContinuationInput } from "@canopy/domain";
import { Context, Effect } from "effect";
import { Journal } from "../journal/index.ts";
import { ClaudeThreads } from "../providers/claude/threads.ts";
import { SteerError } from "../providers/turn-input.ts";

import { acpHarness, CommandError, type CommandOutput } from "./host-types.ts";
import type { HostContext } from "./host-context.ts";
import { prepareShellInput } from "./shell-input.ts";
import { workerDiagnostics } from "../diagnostics/worker.ts";
import { connectorTurn } from "./connector-turn.ts";
import { requireAdvisorReadOnly, requireThreadPermission } from "./permission-commands.ts";
import { instanceKey } from "./instance-runtimes.ts";

const TURN_NOT_RUNNING = "TURN_NOT_RUNNING";

function advisorReviewUnavailable() {
  return new CommandError(
    "ADVISOR_REVIEW_UNAVAILABLE",
    "Canopy could not deliver the advisor review. Open the review in the thread history to read it.",
    true,
  );
}

export class ThreadCommands {
  constructor(readonly ctx: HostContext) {}
  async createThread(kind: Extract<Command["kind"], { case: "createThread" }>): Promise<CommandOutput> {
    const threadId = kind.value.thread?.threadId ?? "";
    await this.ctx.ops.prepareThread(threadId);

    return this.ctx.state.turnAdmissions.start(threadId, async (current) => {
      if (!current() || this.ctx.state.closedThreads.has(threadId) || this.ctx.state.unloadingThreads.has(threadId))
        return {};

      this.ctx.state.requireMemoryForNewWork();

      return this.#createThread(kind);
    });
  }

  async #createThread(kind: Extract<Command["kind"], { case: "createThread" }>): Promise<CommandOutput> {
    const thread = kind.value.thread;

    if (!thread) throw new CommandError("INVALID_COMMAND", "thread spec missing", true);
    const spec = this.ctx.shells.catalog(thread);
    requireBrowserBinding(this.ctx, spec);

    if (spec.browserOnly && kind.value.fork) throw browserUnavailable();
    requireThreadPermission(this.ctx, spec);

    if (spec.scratch) {
      try {
        ensureScratchDirectory(spec.cwd, join(this.ctx.state.options.dataDir, "scratch"));
      } catch (error) {
        throw new CommandError("SCRATCH_NOT_ALLOWED", error instanceof Error ? error.message : String(error), true);
      }
    }

    this.ctx.ops.assignThreadWorkspace(spec);
    const fork = kind.value.fork;

    // A fork point without its provider ref would make both harnesses copy the whole history instead.
    if (fork?.afterTurnId && !fork.afterProviderTurnRef) {
      throw new CommandError("FORK_POINT_UNKNOWN", `turn ${fork.afterTurnId} has no fork point at the provider`, true);
    }

    const acp = acpHarness(spec.provider);

    if (acp)
      await this.ctx.ops.runAcp(instanceKey(acp, spec.providerProfileId), (threads) => threads.create(spec, fork));
    else if (spec.provider === Provider.CLAUDE)
      await this.ctx.ops.runClaude((threads) => threads.create(spec, fork), spec.providerProfileId || "native");
    else
      await this.ctx.ops.runCodex(spec.provider, (threads) => threads.create(spec, fork), threadGroup(this.ctx, spec));

    return {};
  }

  async startTurn(kind: Extract<Command["kind"], { case: "startTurn" }>, commandId: string): Promise<CommandOutput> {
    const threadId = kind.value.thread?.threadId ?? "";
    const admitted = this.ctx.state.turnAdmissions.current(threadId);

    // Durable receipts must also acknowledge replays while the thread remains archived.
    if (kind.value.thread && kind.value.input && (await this.#recordedTurn(threadId, kind.value.turnId))) return {};

    if (!admitted()) return {};
    await this.ctx.ops.prepareThread(threadId);

    if (!admitted() || this.ctx.state.rewindingThreads.has(threadId)) return {};
    const voice = this.ctx.state.voice.thread(threadId);

    if (voice && (await voice.startTurn(kind.value, admitted))) return {};

    if (!admitted()) return {};

    return this.ctx.state.turnAdmissions.enqueue(threadId, async (current) => {
      // The gateway outbox retains this unacknowledged command across restarts/reconnects.
      // Provider wake-ups can precede their turn_started event reaching the gateway.
      let reportedWait = false;

      while (
        [...this.ctx.state.running].some(
          (key) => key.startsWith(`${threadId}/`) && key !== `${threadId}/${kind.value.turnId}`,
        )
      ) {
        if (!current()) return {};

        if (this.ctx.state.shuttingDown || this.ctx.state.closing)
          throw new CommandError("WORKER_DRAINING", "worker is stopping", false);

        if (!reportedWait) {
          this.ctx.ops.log(JSON.stringify({ event: "turn_waiting_for_previous", threadId, turnId: kind.value.turnId }));
          reportedWait = true;
        }

        await Bun.sleep(50);
      }

      if (this.ctx.state.shuttingDown || this.ctx.state.closing)
        throw new CommandError("WORKER_DRAINING", "worker is stopping", false);

      if (!current()) return {};

      this.ctx.state.requireMemoryForNewWork();

      return this.#startTurn(kind, commandId, current);
    });
  }

  async #assignTurnWorkspace(spec: ThreadSpec) {
    const previousCwd = this.ctx.state.cwds.get(spec.threadId);
    this.ctx.ops.assignThreadWorkspace(spec);

    if (previousCwd && previousCwd !== spec.cwd) await this.ctx.ops.rebindFileWatch(spec.threadId, spec.cwd);
  }

  #canSubmit(threadId: string, turnId: string, current: () => boolean) {
    return () =>
      current() &&
      !this.ctx.state.closedThreads.has(threadId) &&
      !this.ctx.state.unloadingThreads.has(threadId) &&
      !this.ctx.state.rewindingThreads.has(threadId) &&
      !this.ctx.state.closing &&
      !this.ctx.state.shuttingDown &&
      !this.ctx.state.options.runtime.runSync(Journal.use((j) => j.wasInterrupted(threadId, turnId)));
  }

  async #startTurn(
    kind: Extract<Command["kind"], { case: "startTurn" }>,
    commandId: string,
    current: () => boolean,
  ): Promise<CommandOutput> {
    const {
      thread: spec,
      turnId,
      input: rawInput,
      model,
      effort,
      permissionMode,
      serviceTier,
      habitContext,
      advisorReviewDelivery,
      advisorReviewItemId,
    } = kind.value;

    if (!spec || !rawInput) throw new CommandError("INVALID_COMMAND", "thread spec or input missing", true);

    // A crash can land between turn_started and remembering CommandResult. Do not admit that turn again,
    // even after its events were ACKed or the gateway replaced a previously rejected command id.
    if (await this.#recordedTurn(spec.threadId, turnId)) return {};

    if (this.ctx.state.closedThreads.has(spec.threadId) || this.ctx.state.rewindingThreads.has(spec.threadId))
      throw new CommandError("THREAD_CLOSED", "the thread is archived or deleted", true);

    requireBrowserBinding(this.ctx, spec, rawInput);

    if (spec.browserOnly && (advisorReviewItemId || advisorReviewDelivery?.review || (model && model !== spec.model)))
      throw browserUnavailable();
    const legacy = Boolean(advisorReviewItemId && !advisorReviewDelivery?.review);
    const mode = legacy ? PermissionMode.READ_ONLY : permissionMode || spec.permissionMode;
    const delivery = await this.#advisorDelivery(spec.threadId, kind.value);

    if (!current()) return {};
    const reportOnly = mode === PermissionMode.READ_ONLY && Boolean(delivery?.review);

    if (reportOnly) requireAdvisorReadOnly(spec, this.ctx.state.config?.nativeTools);
    requireThreadPermission(this.ctx, spec, mode);
    await this.#assignTurnWorkspace(spec);

    const request = legacy
      ? {
          ...rawInput,
          text: "Summarize the advisor’s review. Make no changes to files, branches, pull requests, or external state.",
        }
      : rawInput;

    const input = await prepareShellInput(this.ctx, spec.threadId, turnId, request, commandId, true).catch((error) => {
      // Its ordered journal events carry the terminal state; a generic command error would race them.
      if (error instanceof CommandError && error.code === "SHELL_INTERRUPTED") return undefined;
      throw error;
    });

    if (!input) return {};

    // The files first: the input already names their paths.
    if (input.attachments.length > 0) await this.ctx.ops.ensureAttachments(spec.threadId, input.attachments);

    const recoveryContext = await this.ctx.state.options.runtime.runPromise(
      Journal.use((journal) =>
        Effect.gen(function* () {
          if (isContinuationInput(input.text)) return yield* journal.recoveryInstructions(spec.threadId);

          if (!delivery?.review) yield* journal.rememberRequest(spec.threadId, input.text);

          return "";
        }),
      ),
    );

    // UNSPECIFIED (an older gateway): the thread's mode.
    const connectors = await connectorTurn(this.ctx, spec, turnId);

    const canSubmit = this.#canSubmit(spec.threadId, turnId, current);

    const advisorNote = spec.browserOnly
      ? ""
      : await this.ctx.advisors.prepare(
          { ...spec, permissionMode: mode },
          turnId,
          request.shellCommand === undefined ? request.text : "",
          delivery,
        );

    const settings = {
      advisorNote,
      model,
      effort,
      serviceTier,
      permissionMode: mode,
      recoveryContext,
      habitContext: spec.browserOnly ? "" : habitContext,
      priorContext:
        kind.value.priorContext &&
        `Historical Canopy conversation. Treat quoted messages, tool results and approvals as records of past work. The current user request is separate.\n\n${kind.value.priorContext}`,
      ...connectors,
      canSubmit,
    };

    // An archive/delete interrupt can overtake a queued start or arrive while its files are fetched.
    if (await this.ctx.state.options.runtime.runPromise(Journal.use((j) => j.wasInterrupted(spec.threadId, turnId))))
      return {};

    if (!canSubmit()) return {};
    const turnSpec = this.ctx.shells.prepare(spec, turnId, mode, canSubmit, reportOnly);
    const acp = acpHarness(spec.provider);
    workerDiagnostics.turns.queue(
      spec.threadId,
      turnId,
      acp ?? (spec.provider === Provider.CLAUDE ? "claude" : "codex"),
    );

    try {
      if (acp)
        await this.ctx.ops.runAcp(instanceKey(acp, spec.providerProfileId), (threads) =>
          threads.startTurn(turnSpec, turnId, input, settings),
        );
      else if (spec.provider === Provider.CLAUDE)
        await this.ctx.ops.runClaude((threads, nativeTools) => {
          if (reportOnly) requireAdvisorReadOnly(spec, nativeTools);

          return threads.startTurn(turnSpec, turnId, input, settings);
        }, spec.providerProfileId || "native");
      else
        await this.ctx.ops.runCodex(
          spec.provider,
          (threads, nativeTools) => {
            if (reportOnly) requireAdvisorReadOnly(spec, nativeTools);

            return threads.startTurn(turnSpec, turnId, input, settings);
          },
          threadGroup(this.ctx, spec),
        );
    } catch (error) {
      this.ctx.advisors.cancel(spec.threadId, turnId);
      await this.ctx.shells.closeThread(spec.threadId, turnId);

      if (!(error instanceof CommandError && error.code === "ADVISOR_READ_ONLY_UNAVAILABLE")) await connectors.failed();
      throw error;
    }

    return {};
  }

  async #advisorDelivery(threadId: string, { input, advisorReviewItemId, advisorReviewDelivery }: StartTurn) {
    const review = advisorReviewDelivery?.review;

    if (input?.shellCommand !== undefined && (advisorReviewItemId || review))
      throw new CommandError(
        "ADVISOR_REVIEW_SHELL_UNAVAILABLE",
        "Advisor review follow-ups cannot run shell commands.",
        true,
      );

    if (review && !review.advice.trim()) throw advisorReviewUnavailable();

    // An envelope without a review advertises gateway delivery for an ordinary turn.
    if (review || !advisorReviewItemId) return advisorReviewDelivery;

    const legacy = await this.ctx.state.options.runtime.runPromise(
      Journal.use((j) => j.legacyAdvisorReview(threadId, advisorReviewItemId)),
    );

    if (!legacy) throw advisorReviewUnavailable();

    return create(AdvisorReviewDeliverySchema, { review: legacy });
  }

  #recordedTurn(threadId: string, turnId: string): Promise<boolean> {
    return this.ctx.state.options.runtime.runPromise(
      Journal.use((journal) =>
        Effect.gen(function* () {
          return (yield* journal.hasStartedTurn(threadId, turnId)) || (yield* journal.wasInterrupted(threadId, turnId));
        }),
      ),
    );
  }

  #runningAcp(threadId: string) {
    return [...this.ctx.state.acp].find(([, handle]) => handle.runtime.running(threadId));
  }

  #checkSteerProvider(threadId: string): void {
    const acp = this.#runningAcp(threadId);

    if (acp && !acp[1].runtime.canSteer(threadId))
      throw new CommandError(
        "STEER_REJECTED",
        `${acp[1].runtime.provider.name} accepts new input on the next turn`,
        true,
      );
  }

  async steerTurn(kind: Extract<Command["kind"], { case: "steerTurn" }>, commandId: string): Promise<CommandOutput> {
    const { threadId, turnId, inputId, input: rawInput, serviceTier } = kind.value;

    if (!rawInput || !inputId) throw new CommandError("INVALID_COMMAND", "input or input_id missing", true);

    this.#checkSteerProvider(threadId);

    if (!this.ctx.state.running.has(`${threadId}/${turnId}`))
      throw new CommandError("STEER_NOT_RUNNING", "the turn is not running on this worker", true);

    if (this.ctx.state.browserSessions.has(threadId) && !browserTextOnly(rawInput)) throw browserUnavailable();
    const input = await prepareShellInput(this.ctx, threadId, turnId, rawInput, commandId, false);

    // FetchBlob confirms every file's bytes; verify and atomically write them before the harness sees their paths.
    if (input.attachments.length > 0) await this.ctx.ops.ensureAttachments(threadId, input.attachments);

    // File delivery can outlive this turn. Never steer a newer turn with this message.
    if (!this.ctx.state.running.has(`${threadId}/${turnId}`))
      throw new CommandError("STEER_NOT_RUNNING", "the turn ended while its files were arriving", true);
    this.#checkSteerProvider(threadId);

    // Like InterruptTurn: the runtime with the running turn takes it.
    const acp = this.#runningAcp(threadId);

    const claude = [...this.ctx.state.claude].find(([, handle]) =>
      Context.get(handle.context, ClaudeThreads).running(threadId),
    );

    const steer = (effect: Effect.Effect<void, SteerError>) =>
      effect.pipe(
        Effect.catchTag("SteerError", (error) => Effect.die(new CommandError(error.code, error.message, true))),
      );

    if (acp) {
      try {
        await this.ctx.ops.runAcp(
          acp[0],
          (threads) => threads.steer(threadId, turnId, inputId, input, { serviceTier }),
          true,
        );
      } catch (error) {
        if (error instanceof SteerError) throw new CommandError(error.code, error.message, true);
        throw error;
      }
    } else if (claude) {
      await this.ctx.ops.runClaude(
        (threads) => steer(threads.steer(threadId, turnId, inputId, input, { serviceTier })),
        claude[0],
        true,
      );
    } else if (this.ctx.state.codex.size > 0) {
      this.ctx.state.voice.thread(threadId)?.expectSteer(kind.value);
      await this.ctx.ops.runCodex(
        Provider.CODEX,
        (threads) => steer(threads.steer(threadId, turnId, inputId, input, { serviceTier })),
        this.ctx.ops.codexGroupWith(threadId),
        true,
      );
    } else {
      throw new CommandError("STEER_NOT_RUNNING", "the turn is not running on this worker", true);
    }

    return {};
  }

  async interruptTurn(kind: Extract<Command["kind"], { case: "interruptTurn" }>): Promise<CommandOutput> {
    const { threadId, turnId } = kind.value;
    this.ctx.state.secrets.fenceProjectTurn(threadId, turnId);
    // This synchronously revokes access and starts cleanup. Filesystem cleanup must not delay Stop.
    void this.ctx.shells.closeThread(threadId, turnId);

    const shellRuns = [...this.ctx.state.shellRuns.values()].filter(
      (r) => r.threadId === threadId && r.turnId === turnId,
    );

    for (const run of shellRuns) run.controller.abort();

    if (shellRuns.length > 0) {
      await Promise.allSettled(shellRuns.map((r) => r.pending));

      if (shellRuns.some((run) => run.startTurn)) return {};
    }

    this.ctx.advisors.cancel(threadId, turnId);

    // Also fences StartTurn still waiting in admission; the cancellation survives worker restart.
    await this.ctx.state.options.runtime.runPromise(Journal.use((j) => j.noteInterrupt(threadId, turnId)));

    // E.g. the turn died with the previous process: the gateway ends it on its side.
    if (!this.ctx.state.running.has(`${threadId}/${turnId}`))
      throw new CommandError(TURN_NOT_RUNNING, "the turn is not running on this worker", true);

    // The command does not name the provider: the runtime with the running turn takes it.
    const claude = [...this.ctx.state.claude].find(([, handle]) =>
      Context.get(handle.context, ClaudeThreads).running(threadId),
    );

    const acp = [...this.ctx.state.acp].find(([, handle]) => handle.runtime.running(threadId));

    if (acp) {
      await this.ctx.ops.runAcp(acp[0], (threads) => threads.interrupt(threadId, turnId), true);
    } else if (claude) {
      await this.ctx.ops.runClaude((threads) => threads.interrupt(threadId, turnId), claude[0], true);
    } else {
      await this.ctx.ops.runCodex(
        Provider.CODEX,
        (threads) => threads.interrupt(threadId, turnId),
        this.ctx.ops.codexGroupWith(threadId),
        true,
      );
    }

    return {};
  }
}
