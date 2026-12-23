import { acceptsAdvisorTurn, observeAdvisorScope } from "./advisor-permissions.ts";
import type { VoiceCall } from "../../runtime/voice-call.ts";
import type { BackgroundProcessScope } from "@canopy/process-governor";
import { GoalDirective, type ForkSpec, type ThreadSpec, type UserInput } from "@canopy/contracts";
import { Context, Effect, Fiber, Layer, Stream } from "effect";
import { decodeJson, jsonObject, jsonString } from "../json.ts";
import { Journal } from "../../journal/index.ts";
import type { ModelInit } from "../models.ts";
import { SteerError, type TurnSettings } from "../turn-input.ts";
import { CodexAppServer, type ServerRequestHandler } from "./app-server.ts";
import type { MentionEntryInit } from "../../mentions/catalog.ts";
import { RpcError } from "./rpc.ts";

import { CodexThreadError, type CodexThreadsOptions, type CodexThreadContext, type Entry } from "./thread-types.ts";
import { serverRequestHandler } from "./dynamic-tools.ts";
import { watchRolloutEnds } from "./live-recovery.ts";
import { threadEvents, threadExit } from "./thread-events.ts";
import { threadCatalog, threadTurnSettings } from "./thread-catalog.ts";
import { codexMentionCatalog } from "./mention-catalog.ts";
import { prepareCodexProvider } from "./provider-switch.ts";
import { threadSessions } from "./thread-sessions.ts";
import { codexConnectorMcp } from "./connector-mcp.ts";
import { trackCodexUsage } from "./account-usage.ts";
import { codexThreadCommands } from "./thread-commands.ts";
import { verifiedSandbox } from "./sandbox-profile.ts";
import type { RewindThread } from "@canopy/contracts";
import { codexProjectSecretProtection } from "./project-secret-protection.ts";
import { profileBotLogin, type CodexBotLogin, type CodexBotLoginScope } from "./profile-auth.ts";
import type { CodexBotAuthRoute } from "./bot-auth-route.ts";

export { CodexThreadError, type CodexThreadsOptions, type InteractionInit } from "./thread-types.ts";

export {
  codexAgentBusTools,
  isViewImageCall,
  CODEX_VIEW_IMAGE_TOOL,
  CODEX_VIEW_IMAGE_NAMESPACE,
} from "./dynamic-tools.ts";

export { withUserMentions } from "./thread-registry.ts";
/**
 * Platform threads on Codex (docs/codex-adapter.md): commands -> app-server requests,
 * notifications -> mapper -> journal (first) -> publish. One registry entry per loaded thread.
 *
 * Every turn notes its rollout in the journal (turn_harness). When the app-server process exits on its own, the
 * turns it ran are settled from their rollouts (providers/reconcile.ts; the end Codex recorded, else failed in the
 * harness: "harness process exited") and the runtime reports failure() so the host starts a new app-server for the
 * next command (docs/durability.md, "Rekoncyliacja z transkryptu harnessu").
 */

export class CodexThreads extends Context.Service<
  CodexThreads,
  {
    voice(spec: ThreadSpec, call: VoiceCall): Effect.Effect<void, Error>;
    readAccount(): Effect.Effect<{ email: string; plan: string } | undefined, CodexThreadError>;
    /** Reads credentials from this instance's app-server for a local isolated bot. */
    botLogin(destination: CodexBotAuthRoute, scope?: CodexBotLoginScope): Effect.Effect<CodexBotLogin, Error>;
    /** Creates the Codex thread (new or fork) and records thread_ready. Returns the Codex thread id. */
    create(spec: ThreadSpec, fork?: ForkSpec): Effect.Effect<string, CodexThreadError>;
    prepareProvider(
      spec: ThreadSpec,
      candidate: string,
    ): Effect.Effect<{ providerThreadId: string; resumed: boolean }, CodexThreadError>;
    rewind(request: RewindThread): Effect.Effect<{ providerThreadId?: string }, CodexThreadError>;
    /** Starts a turn; resumes the Codex thread first when this process has not loaded it. */
    startTurn(
      spec: ThreadSpec,
      turnId: string,
      input: UserInput,
      settings?: TurnSettings,
    ): Effect.Effect<string, CodexThreadError>;
    interrupt(threadId: string, turnId: string): Effect.Effect<void, CodexThreadError>;
    /** Adds input to the running turn (turn/steer); idempotent by inputId. */
    steer(
      threadId: string,
      turnId: string,
      inputId: string,
      input: UserInput,
      settings?: Pick<TurnSettings, "serviceTier">,
    ): Effect.Effect<void, SteerError>;
    /** Models a profile offers (model/list, plus the proxy's models for a CLIProxyAPI profile). */
    listModels(
      profileId: string,
      refresh?: boolean,
    ): Effect.Effect<{ models: ModelInit[]; detail?: string }, CodexThreadError>;
    /** Skills, plugins and apps for the composer in a folder (codex/catalog.ts); refresh = re-scan skills. */
    listMentionCatalog(
      cwd: string,
      refresh: boolean,
    ): Effect.Effect<{ entries: MentionEntryInit[]; notes: string[] }, CodexThreadError>;
    /** Sets, pauses, resumes, completes or clears the thread's Codex goal (docs/goals.md). */
    setGoal(
      spec: ThreadSpec,
      directive: GoalDirective,
      objective: string,
      tokenBudget: bigint,
      restore?: { goalId: string; commandId: string },
    ): Effect.Effect<void, CodexThreadError>;
    /** Releases this thread's native work and MCP resources, retaining its durable history. */
    unload(threadId: string): Effect.Effect<void, CodexThreadError>;
    /** Terminates a background process (task id = Codex process id). */
    stopTask(threadId: string, taskId: string): Effect.Effect<void, CodexThreadError>;
    permitsAdvisorInspection(spec: ThreadSpec, turnId: string): boolean;
    running(threadId: string): boolean;
    /** Background processes still running, per platform thread. */
    backgroundTasks(): ReadonlyMap<string, readonly string[]>;
    /** One scope for every thread in this app-server. Capture only after active work has drained. */
    backgroundProcessScope(): BackgroundProcessScope | undefined;
    /** Includes turns admitted before their first notification reaches the host. */
    hasActiveTurns(): boolean;
    /** Why this runtime cannot serve any more (its app-server process exited), else undefined. */
    failure(): string | undefined;
    /** The platform thread is loaded in this process (started or resumed here). */
    has(threadId: string): boolean;
  }
>()("canopy/worker/CodexThreads") {
  static readonly layer = (options: CodexThreadsOptions) => {
    // The app-server needs the request handler before the registry exists; route through a reference.
    let route: ServerRequestHandler = async (request) => {
      throw new RpcError(request.method, -32601, "not ready");
    };

    return Layer.effect(
      CodexThreads,
      make(options, (handler) => (route = handler)),
    ).pipe(
      Layer.provide(
        CodexAppServer.layer({
          launch: options.launch,
          ...(options.browser && { cwd: options.browser.cwd }),
          clientVersion: options.clientVersion,
          onServerRequest: (request) => route(request),
        }),
      ),
    );
  };
}

function openProjectSecretProtection(launch: CodexThreadsOptions["launch"], codex: CodexAppServer["Service"]) {
  return Effect.acquireRelease(
    Effect.try(() => {
      const protection = codexProjectSecretProtection(launch, codex.userAgent);

      return protection ? { protection, unsubscribe: codex.onAccountUpdated(protection.accountChanged) } : undefined;
    }).pipe(Effect.orElseSucceed(() => undefined)),
    (resource) =>
      Effect.promise(async () => {
        resource?.unsubscribe();
        await resource?.protection.close();
      }),
  ).pipe(Effect.map((resource) => resource?.protection));
}

function configuredEffort(codex: CodexAppServer["Service"]) {
  // Read the launched config so explicit launch flags can override the effort configured in Canopy.
  return Effect.cached(
    codex.request("config/read", {}).pipe(
      Effect.map((response) => response?.config?.model_reasoning_effort ?? undefined),
      Effect.timeout("5 seconds"),
      Effect.orElseSucceed(() => undefined),
    ),
  );
}

const make = (options: CodexThreadsOptions, setRoute: (handler: ServerRequestHandler) => void) =>
  Effect.gen(function* () {
    const codex = yield* CodexAppServer;
    const journal = yield* Journal;
    const botLogin = yield* profileBotLogin(options);
    const projectSecrets = options.browser ? undefined : yield* openProjectSecretProtection(options.launch, codex);

    const ctx: CodexThreadContext = {
      options,
      codex,
      journal,
      byPlatform: new Map(),
      byCodex: new Map(),
      mcpSpecs: new Map(),
      failure: undefined,
      ...(projectSecrets && { projectSecrets }),
    };

    const { record, drainRollout } = threadEvents(ctx);
    const usage = trackCodexUsage(ctx);

    ctx.connectorMcp = codexConnectorMcp(ctx);
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        for (const entry of ctx.byPlatform.values()) entry.turnStartPublication.close();
        await ctx.connectorMcp?.close();
      }),
    );
    let processing = 0;
    const scope = yield* Effect.scope;
    const settleAfterExit = threadExit(ctx);

    // One consumer, in order, for every notification of every loaded thread.
    const consumer = yield* Effect.forkScoped(
      codex.notifications.pipe(
        // Only final speech belongs in the conversation. SDP and media never reach the journal.
        Stream.filter(
          ({ method }) => !method.startsWith("thread/realtime/") || method === "thread/realtime/transcript/done",
        ),
        Stream.runForEach((notification) => {
          if (notification.method === "account/updated") {
            return Effect.sync(usage.accountChanged).pipe(
              Effect.andThen(options.readQuota ? Effect.forkIn(usage.read, scope) : Effect.void),
            );
          }

          if (notification.method === "account/rateLimits/updated")
            return Effect.sync(() => usage.update(notification.params.rateLimits)).pipe(
              Effect.flatMap((exhausted) =>
                exhausted ? Effect.forkIn(usage.read, scope).pipe(Effect.asVoid) : Effect.void,
              ),
            );

          const threadId = jsonString(jsonObject(decodeJson(notification.params ?? null))?.["threadId"]);
          const entry = threadId ? ctx.byCodex.get(threadId) : undefined;

          if (entry) observeAdvisorScope(entry, notification);

          if (notification.method === "thread/closed" && entry) {
            ctx.projectSecrets?.reset(entry.platformId);
            entry.turnStartPublication.cancelPending();
            entry.onClosed?.();
          }

          if (entry?.sandboxProfile && notification.method === "thread/settings/updated") {
            const { sandboxPolicy, ...settings } = notification.params.threadSettings;

            if (!verifiedSandbox(entry.sandboxProfile, { ...settings, sandbox: sandboxPolicy }))
              entry.sandboxProfileInvalid = true;
          }

          return entry
            ? Effect.acquireUseRelease(
                Effect.sync(() => processing++),
                () => record(entry, notification).pipe(Effect.ignore),
                () =>
                  Effect.sync(() => {
                    processing--;
                    options.onActivitySettled?.();
                  }),
              )
            : Effect.void;
        }),
      ),
    );

    const watcher = yield* Effect.forkScoped(watchRolloutEnds(ctx, drainRollout));

    // Let the last notifications finish journaling before reconciling this process's remaining turns.
    yield* Effect.forkScoped(
      codex.exited.pipe(
        Effect.tap(() => Fiber.interrupt(watcher)),
        Effect.tap(() => Effect.promise(() => ctx.projectSecrets?.close() ?? Promise.resolve())),
        Effect.tap(() => Fiber.await(consumer)),
        Effect.flatMap(settleAfterExit),
        Effect.ignore,
      ),
    );

    if (options.onUsage) yield* Effect.forkScoped(usage.read);

    if (options.readQuota) yield* Effect.forkScoped(usage.poll);
    setRoute(options.browser?.auth.onServerRequest ?? serverRequestHandler(ctx));

    const instanceEffort = yield* configuredEffort(codex);
    const catalog = threadCatalog(ctx, instanceEffort);
    ctx.mediaForModel = catalog.mediaForModel;
    const turnSettings = threadTurnSettings(ctx, catalog);
    const sessions = threadSessions(ctx);

    return CodexThreads.of({
      voice: threadVoice(ctx, sessions),
      readAccount: usage.readAccount,
      botLogin,
      prepareProvider: (spec, candidate) => prepareCodexProvider(ctx, spec, candidate),
      ...codexThreadCommands(ctx, sessions, turnSettings),
      listModels: catalog.listModels,
      listMentionCatalog: codexMentionCatalog(ctx, scope),
      permitsAdvisorInspection: (spec, turnId) => acceptsAdvisorTurn(ctx, spec, turnId),
      running: (id) => runningTurn(ctx.byPlatform.get(id)),
      backgroundProcessScope: codex.backgroundProcessScope,
      backgroundTasks: () =>
        new Map(
          [...ctx.byPlatform.values()].flatMap((entry) =>
            entry.mapper.backgroundTasks.length > 0 ? [[entry.platformId, entry.mapper.backgroundTasks] as const] : [],
          ),
        ),
      hasActiveTurns: () =>
        processing > 0 ||
        [...ctx.byPlatform.values()].some(
          (entry) => entry.recordingNotifications || runningTurn(entry) || (entry.suppressedNativeTurns?.size ?? 0) > 0,
        ),
      failure: () => ctx.failure,
      has: (threadId) => ctx.byPlatform.has(threadId),
    });
  });

function runningTurn(entry: Entry | undefined) {
  return !!entry && (entry.pendingTurns.size > 0 || entry.activeTurns.size > 0);
}

function threadVoice(
  ctx: CodexThreadContext,
  sessions: ReturnType<typeof threadSessions>,
): CodexThreads["Service"]["voice"] {
  return (spec, call) =>
    Effect.gen(function* () {
      if (call.signal.aborted) return;
      const previous = ctx.byPlatform.get(spec.threadId);

      if (
        previous &&
        (previous.pendingTurns.size ||
          previous.codexId !== spec.providerThreadId ||
          (previous.activeTurns.size > 0 && previous.cwd !== spec.cwd) ||
          (!previous.activeTurns.size && previous.mapper.backgroundTasks.length))
      )
        return yield* Effect.fail(new Error("Finish the current task before starting a voice call."));
      const loaded = yield* sessions.ensureLoaded(spec);

      if (call.signal.aborted) return;
      // Reconfiguring unsubscribes from the native thread. Keep an active turn attached
      // and use its verified policy. Restore the current thread settings when idle.
      const joining = previous === loaded && loaded.activeTurns.size > 0;
      const entry = previous === loaded && !joining ? yield* sessions.reconfigure(spec, loaded) : loaded;

      if (
        call.signal.aborted ||
        ctx.byPlatform.get(spec.threadId) !== entry ||
        entry.sandboxProfileInvalid ||
        entry.voicePolicyOverridden ||
        entry.voicePolicy?.permissionMode !== spec.permissionMode ||
        entry.voicePolicy.providerBindingId !== spec.providerBindingId ||
        entry.voicePolicy.providerProfileId !== spec.providerProfileId ||
        (!joining && runningTurn(entry))
      )
        return;
      yield* call.run(ctx.codex, entry.codexId);
    });
}
