import { advisorTurnPolicy } from "./advisor-permissions.ts";
import { adjustCodexGoalBudget, restoreCodexGoal } from "./goal-switch.ts";
import type { v2 } from "@canopy/codex-protocol";
import { workerDiagnostics } from "../../diagnostics/worker.ts";
import { GoalDirective, PermissionMode, type ThreadSpec, type UserInput } from "@canopy/contracts";
import { Effect } from "effect";
import { SteerError, type TurnSettings } from "../turn-input.ts";
import { codexThreadCwd } from "./thread-params.ts";
import { codexUserInput } from "./input.ts";
import type { CodexAppServerError } from "./app-server.ts";

import { CodexThreadError, fail, type CodexThreadContext, type Entry } from "./thread-types.ts";
import type { threadSessions } from "./thread-sessions.ts";
import type { threadTurnSettings } from "./thread-catalog.ts";
import { threadEvents, turnHarness } from "./thread-events.ts";
import { refreshCodexConnectors } from "./connector-mcp.ts";
import { projectSecretGuard } from "../../runtime/project-secret-guard.ts";

function additionalTurnContext(settings?: TurnSettings) {
  const { habitContext, advisorNote, priorContext } = settings ?? {};

  if (!habitContext && !advisorNote && !priorContext) return {};

  return {
    additionalContext: {
      ...(habitContext && { "canopy.projectHabits": { kind: "untrusted" as const, value: habitContext } }),
      ...(advisorNote && { "canopy.advisor": { kind: "untrusted" as const, value: advisorNote } }),
      ...(priorContext && { "canopy.priorConversation": { kind: "untrusted" as const, value: priorContext } }),
    },
  };
}

// Start buffering before the RPC. Exit reconciliation waits for the response and its buffered notifications.
function bufferUntilBound(entry: Entry, record: ReturnType<typeof threadEvents>["record"]) {
  const admission = Promise.withResolvers<void>();
  entry.pendingTurns.add(admission.promise);

  return Effect.gen(function* () {
    entry.pendingTurns.delete(admission.promise);
    yield* record(entry).pipe(Effect.ignore);
  }).pipe(Effect.ensuring(Effect.sync(admission.resolve)));
}

function reserveStart(
  ctx: CodexThreadContext,
  entry: Entry,
  settings: TurnSettings | undefined,
  record: ReturnType<typeof threadEvents>["record"],
) {
  // A goal can wake during async preparation. Check and start buffering under the same
  // lock as turn/started so turn/start cannot rebind a published native turn.
  return Effect.gen(function* () {
    if (ctx.byPlatform.get(entry.platformId) !== entry || settings?.canSubmit?.() === false) return undefined;

    if (entry.sandboxProfileInvalid)
      return yield* new CodexThreadError({
        threadId: entry.platformId,
        operation: "turn/start",
        message: "The loaded Codex session lost its verified sandbox profile.",
      });

    // The runtime already queues command turns. Only a native wake can bypass that queue.
    if ([...entry.activeTurns.values()].some((turn) => !turn.command))
      return yield* new CodexThreadError({
        threadId: entry.platformId,
        operation: "turn/start",
        // The gateway retries this rejection with the same turn id.
        message: "a turn of this thread is already running",
      });

    return bufferUntilBound(entry, record);
  }).pipe(entry.recording.withPermit);
}

function admitCommand(ctx: CodexThreadContext, entry: Entry, turnId: string, providerTurn: string) {
  const harness = entry.rolloutPath ? turnHarness(entry, providerTurn, entry.rolloutPath) : undefined;

  return ctx.journal
    .admitTurn(entry.platformId, turnId, harness)
    .pipe(Effect.mapError(fail(entry.platformId, "record admission")));
}

/** Only a negative RPC response rejects the input. A lost response or failed journal admission can still echo. */
const trackInput =
  (entry: Entry, clientId: string, input: UserInput, connectorNote?: string) =>
  <A>(request: Effect.Effect<A, CodexAppServerError>) => {
    if ((!input.mentions.length && !connectorNote) || entry.completedMentions.has(clientId)) return request;
    const pending = entry.mentions.get(clientId) ?? { text: input.text, mentions: input.mentions, requests: 0 };
    pending.requests++;
    entry.mentions.set(clientId, pending);

    return request.pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          // A concurrent redelivery can still be accepted under the same client ID.
          if (error.code === undefined || entry.mentions.get(clientId) !== pending) return;
          pending.requests--;

          if (!pending.requests) entry.mentions.delete(clientId);
        }),
      ),
    );
  };

export function threadTurns(
  ctx: CodexThreadContext,
  ensureLoaded: ReturnType<typeof threadSessions>["ensureLoaded"],
  turnSettings: ReturnType<typeof threadTurnSettings>,
  reconfigure: ReturnType<typeof threadSessions>["reconfigure"],
) {
  const { codex, mcpSpecs, byPlatform } = ctx;
  const { record } = threadEvents(ctx);

  return {
    startTurn: Effect.fn("CodexThreads.startTurn")(function* (
      spec: ThreadSpec,
      turnId: string,
      input: UserInput,
      settings?: TurnSettings,
    ) {
      if (settings?.canSubmit?.() === false) return "";
      const admitted = byPlatform.get(spec.threadId)?.platformToCodex.get(turnId);

      if (admitted) return admitted;

      if (
        spec.sandboxProfile &&
        (input.shellCommand !== undefined ||
          (settings?.permissionMode && settings.permissionMode !== PermissionMode.FULL_AUTO))
      )
        return yield* new CodexThreadError({
          threadId: spec.threadId,
          operation: "turn/start",
          message:
            "A custom Codex sandbox profile requires Sandbox mode and cannot run direct composer shell commands.",
        });
      const enteredAt = workerDiagnostics.enabled ? workerDiagnostics.monotonic() : 0;
      const previous = mcpSpecs.get(spec.threadId);
      let entry = yield* ensureLoaded(spec, settings?.recoveryContext);
      const known = entry.platformToCodex.get(turnId);

      if (known) return known; // redelivered StartTurn: the turn already exists

      entry = yield* refreshCodexConnectors(ctx, reconfigure, spec, entry, previous);
      yield* Effect.tryPromise({
        try: () => settings?.connectorsReady?.() ?? Promise.resolve(),
        catch: () =>
          new CodexThreadError({
            threadId: spec.threadId,
            operation: "connectors",
            message: "Could not record connector attachment",
          }),
      });
      workerDiagnostics.turns.begin(spec.threadId, turnId, "codex", enteredAt);
      const chosen = yield* turnSettings(spec, settings);

      const mode = settings?.permissionMode || spec.permissionMode;
      const advisorScope = yield* advisorTurnPolicy(ctx, entry, spec, turnId, mode);

      return yield* Effect.acquireUseRelease(
        reserveStart(ctx, entry, settings, record),
        (release) => {
          if (!release) return Effect.succeed("");
          const cwd = spec.enableWorktreeSwitch && !spec.sandboxProfile ? codexThreadCwd(spec.cwd) : undefined;

          const media = ctx.mediaForModel?.(chosen.model ?? "");

          // Codex keeps turn overrides. Only an accepted turn can restore the verified mode.
          const overridesPolicy = mode !== entry.voicePolicy?.permissionMode;

          if (overridesPolicy) entry.voicePolicyOverridden = true;

          if (entry.shellScope) entry.shellScope.mode = mode;

          return codex
            .request("turn/start", {
              threadId: entry.codexId,
              ...(cwd && { cwd, runtimeWorkspaceRoots: [cwd] }),
              clientUserMessageId: turnId,
              input: [
                ...codexUserInput(input, media),
                ...(settings?.connectorNote
                  ? [{ type: "text" as const, text: settings.connectorNote, text_elements: [] }]
                  : []),
              ],
              ...additionalTurnContext(settings),
              ...chosen,
            })
            .pipe(
              trackInput(entry, turnId, input, settings?.connectorNote),
              Effect.mapError(fail(spec.threadId, "turn/start")),
              Effect.tapError(() => Effect.sync(() => workerDiagnostics.turns.finish(spec.threadId, turnId, true))),
              Effect.tap((response) =>
                Effect.sync(() => {
                  if (advisorScope && entry.builtinReadScope && "sandboxPolicy" in chosen && response.turn.id)
                    entry.advisorReadTurn = { ...advisorScope, nativeId: response.turn.id };
                  Object.assign(entry, media);
                  entry.voicePolicyOverridden = overridesPolicy;
                  entry.serviceTier = chosen.serviceTier;
                  const codexTurn = response.turn.id;
                  entry.mapper.setRequestedServiceTier(chosen.serviceTier || "default", codexTurn);
                  entry.mapper.setModel(chosen.model ?? "", codexTurn);
                  entry.bindCommandTurn(codexTurn, turnId);
                }),
              ),
              Effect.tap(({ turn }) => admitCommand(ctx, entry, turnId, turn.id)),
              Effect.map(({ turn }) => turn.id),
            );
        },
        (release) => release ?? Effect.void,
      );
    }),

    interrupt: Effect.fn("CodexThreads.interrupt")(function* (threadId: string, turnId: string) {
      const entry = byPlatform.get(threadId);
      const codexTurn = entry?.platformToCodex.get(turnId);
      const active = codexTurn && entry?.activeTurns.get(codexTurn);

      if (!entry || !codexTurn || !active || active.ending)
        return yield* new CodexThreadError({ threadId, operation: "interrupt", message: "turn is not running here" });

      if (active.interrupting) return;
      active.interrupting = true;
      yield* codex.request("turn/interrupt", { threadId: entry.codexId, turnId: codexTurn }).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            delete active.interrupting;
          }),
        ),
        Effect.mapError(fail(threadId, "interrupt")),
      );
    }),

    ...threadSteering(ctx),
  };
}

function threadSteering(ctx: CodexThreadContext) {
  const { codex, byPlatform } = ctx;

  return {
    steer: Effect.fn("CodexThreads.steer")(function* (
      threadId: string,
      turnId: string,
      inputId: string,
      input: UserInput,
      settings?: Pick<TurnSettings, "serviceTier">,
    ) {
      const entry = byPlatform.get(threadId);

      if (entry?.steered.has(inputId)) return; // redelivered SteerTurn
      const codexTurn = entry?.platformToCodex.get(turnId);

      if (!entry || !codexTurn || !entry.activeTurns.has(codexTurn) || entry.activeTurns.get(codexTurn)?.ending) {
        return yield* new SteerError({
          code: "STEER_NOT_RUNNING",
          message: "the turn is not running on this worker",
        });
      }

      if (entry.sandboxProfileInvalid || (entry.sandboxProfile && input.shellCommand !== undefined))
        return yield* new SteerError({
          code: "STEER_REJECTED",
          message: "This input cannot run under the loaded Codex sandbox profile.",
        });

      if (settings?.serviceTier && settings.serviceTier !== entry.serviceTier)
        return yield* new SteerError({
          code: "STEER_REJECTED",
          message: "A speed change starts a new turn; queue this message.",
        });

      // expectedTurnId: Codex refuses when another turn (or none) is active by now.
      yield* codex
        .request("turn/steer", {
          threadId: entry.codexId,
          expectedTurnId: codexTurn,
          clientUserMessageId: inputId,
          input: codexUserInput(input, entry),
        })
        .pipe(
          trackInput(entry, inputId, input),
          Effect.mapError((error) =>
            entry.finishedTurns.has(codexTurn) || entry.activeTurns.get(codexTurn)?.ending
              ? new SteerError({
                  code: "STEER_NOT_RUNNING",
                  message: "the turn ended before the message could join it",
                })
              : new SteerError({
                  code: "STEER_REJECTED",
                  message: projectSecretGuard(threadId).redact(error.message),
                }),
          ),
        );
      entry.steered.add(inputId);
    }),
  };
}

export function threadGoals(ctx: CodexThreadContext, ensureLoaded: ReturnType<typeof threadSessions>["ensureLoaded"]) {
  const { codex, byPlatform } = ctx;

  return {
    setGoal: Effect.fn("CodexThreads.setGoal")(function* (
      spec: ThreadSpec,
      directive: GoalDirective,
      objective: string,
      tokenBudget: bigint,
      restore?: { goalId: string; commandId: string },
    ) {
      if (spec.sandboxProfile)
        return yield* new CodexThreadError({
          threadId: spec.threadId,
          operation: "goal",
          message: "Harness goals are unavailable with a custom Codex sandbox profile.",
        });
      const entry = yield* ensureLoaded(spec);

      if (restore) return yield* restoreCodexGoal(ctx, entry, spec, restore, objective, tokenBudget);

      // origin "user": the platform acts for the user who set the goal in the UI.
      const set = (params: Omit<v2.ThreadGoalSetParams, "threadId" | "origin">) =>
        codex.request("thread/goal/set", { threadId: entry.codexId, origin: "user", ...params }).pipe(Effect.asVoid);

      const request = (() => {
        switch (directive) {
          case GoalDirective.RUN:
            // With an objective: a new goal (replaces the current one); without: resume.
            return objective
              ? set({ objective, status: "active", tokenBudget: tokenBudget > 0n ? Number(tokenBudget) : null })
              : set({ status: "active", ...(tokenBudget > 0n && { tokenBudget: Number(tokenBudget) }) });
          case GoalDirective.ADJUST_BUDGET:
            return adjustCodexGoalBudget(ctx, entry.codexId, objective, tokenBudget);
          case GoalDirective.PAUSE:
            return set({ status: "paused" });
          case GoalDirective.COMPLETE:
            return set({ status: "complete" });
          case GoalDirective.CLEAR:
            return codex.request("thread/goal/clear", { threadId: entry.codexId, origin: "user" }).pipe(Effect.asVoid);
          default:
            return Effect.fail({ message: `unknown goal directive ${directive}` });
        }
      })();

      yield* request.pipe(Effect.mapError(fail(spec.threadId, "goal")));
    }),

    stopTask: Effect.fn("CodexThreads.stopTask")(function* (threadId: string, taskId: string) {
      const entry = byPlatform.get(threadId);
      const processId = entry?.mapper.markStopping(taskId);

      if (!entry || !processId)
        return yield* new CodexThreadError({ threadId, operation: "stop", message: "the task is not running here" });
      yield* codex
        .request("thread/backgroundTerminals/terminate", { threadId: entry.codexId, processId })
        .pipe(Effect.mapError(fail(threadId, "stop")));
    }),
  };
}
