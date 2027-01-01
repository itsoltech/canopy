import { create, equals } from "@bufbuild/protobuf";
import {
  CodexVoiceEventSchema,
  ThreadSpecSchema,
  type CodexVoiceEvent,
  type ThreadSpec,
  type ui,
} from "@canopy/contracts";
import { codexVoice } from "@canopy/domain/codex-voices";
import { CODEX_VOICE_CAPABILITY, DISCORD_VOICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { detachDatabaseScope } from "../database-runner.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState } from "./core-context.ts";
import { DiscordCall, sameDiscordTarget, type DiscordTarget } from "../messengers/index.ts";
import { discordDestination, discordRequestValid, linkRequired } from "./discord-voice.ts";
import { DiscordSessions } from "./discord-sessions.ts";
import { VoiceQuestions } from "./voice-questions.ts";
import type { GatewayCore } from "./core.ts";

interface Destination {
  workerId: string;
  thread?: ThreadSpec;
  discord?: DiscordTarget;
}

const unavailable = "Voice mode is unavailable. Check the Codex account and worker connection.";

function validOffer(sdp: string) {
  return (
    sdp.length <= 64 * 1024 &&
    sdp.startsWith("v=0") &&
    /^m=audio /m.test(sdp) &&
    !/^m=(?!audio |application )/m.test(sdp)
  );
}

// Codex can replace an empty session without a rollout on resume. The platform
// thread, binding, workspace, profile and permissions must all remain the same.
function sameThread(initial: ThreadSpec, current?: ThreadSpec) {
  return !!current && equals(ThreadSpecSchema, initial, { ...current, providerThreadId: initial.providerThreadId });
}

/** One stream owns both the transient offer and the lease on its exact WorkerLink. */
export class CodexVoice {
  readonly discord: DiscordSessions;
  readonly #active = new Set<string>();
  readonly #questions = new Map<string, VoiceQuestions>();

  refreshQuestions(threadId: string) {
    void this.#questions
      .get(threadId)
      ?.refresh()
      .catch(() => {});
  }

  constructor(readonly core: GatewayCore) {
    this.discord = new DiscordSessions(core);
  }

  async #destination(request: ui.WatchCodexVoiceRequest): Promise<Destination> {
    const { threadId, botId } = request;

    if (request.discordRouteId || request.discordAccountId) return discordDestination(this.core, request);

    if (botId) return { workerId: await this.core.bots.voiceWorker(botId) };
    const { userId } = this.core[coreState].options;

    return coreRun(this.core, (store) =>
      store.thread(threadId).pipe(
        Effect.flatMap((row) => {
          if (row.owner_user_id !== userId || row.deleted_at)
            return Effect.fail(new ConnectError("Thread unavailable", Code.NotFound));

          if (
            row.settings.browserOnly ||
            row.provider !== "codex" ||
            row.runtime !== "worker" ||
            !row.worker_id ||
            !row.provider_thread_id ||
            row.archived_at ||
            row.rewind_pending_id ||
            row.transfer_pending_id ||
            row.pending_provider_selection
          )
            return Effect.fail(new ConnectError("Voice mode needs an active Codex thread.", Code.FailedPrecondition));

          return Effect.succeed({ workerId: row.worker_id, thread: store.threadSpec(row) });
        }),
      ),
    );
  }

  async *watch(
    input: ui.WatchCodexVoiceRequest,
    signal: AbortSignal,
    current?: () => boolean,
  ): AsyncIterable<CodexVoiceEvent> {
    const request = { ...input, threadId: input.threadId.toLowerCase(), botId: input.botId.toLowerCase() };
    const { botId, threadId, sdp, voice } = request;
    const key = threadId || botId;

    const discord =
      request.discordAccountId || request.discordRouteId || request.discordOwnerId || request.discordChannelId;

    if (
      Boolean(botId) === Boolean(threadId) ||
      !AGENT_WORKER_ID.test(key) ||
      (discord ? !discordRequestValid(request) : !validOffer(sdp))
    )
      throw new ConnectError("Invalid voice request", Code.InvalidArgument);

    if (voice && !codexVoice(voice)) {
      yield create(CodexVoiceEventSchema, {
        state: "error",
        detail: "Codex doesn’t support this voice. Choose another voice and try again.",
      });

      return;
    }

    let destination: Destination;

    try {
      destination = await this.#destination(request);
    } catch (error) {
      if (!discord) throw error;
      yield create(CodexVoiceEventSchema, {
        state: "error",
        detail:
          error instanceof ConnectError && error.code === Code.PermissionDenied
            ? linkRequired
            : "Check the Discord connection and the bot’s Codex voice settings.",
      });

      return;
    }

    const worker = this.core.link.connections.get(destination.workerId);

    if (signal.aborted || (current && !current())) return;

    if (
      !worker?.isOpen ||
      !worker.hello.capabilities.includes(discord ? DISCORD_VOICE_CAPABILITY : CODEX_VOICE_CAPABILITY)
    ) {
      yield create(CodexVoiceEventSchema, {
        state: "error",
        detail: "Connect a worker that supports Codex voice mode.",
      });

      return;
    }

    if (this.#active.has(key) || worker.voiceWatches.size >= 4) {
      yield create(CodexVoiceEventSchema, { state: "error", detail: "End the other voice call first." });

      return;
    }

    this.#active.add(key);

    try {
      yield* this.#session(request, signal, destination, worker);
    } finally {
      this.#active.delete(key);
      this.#questions.delete(key);
    }
  }

  #reply(threadId: string, event: CodexVoiceEvent) {
    void this.#questions
      .get(threadId)
      ?.reply(event.questionToken, event.questionReply)
      .catch(() => {});
  }

  #startQuestions(threadId: string, sessionId: string, signal: AbortSignal, worker: WorkerConnection) {
    const questions = new VoiceQuestions(this.core, threadId, signal, (questionToken, questionContext) =>
      worker.send({ case: "codexVoice", value: { action: "question", sessionId, questionToken, questionContext } }),
    );

    this.#questions.set(threadId, questions);
    this.refreshQuestions(threadId);
  }

  async *#session(
    request: ui.WatchCodexVoiceRequest,
    signal: AbortSignal,
    destination: Destination,
    worker: WorkerConnection,
  ) {
    const sessionId = crypto.randomUUID();
    const lifetime = new AbortController();

    const events = new AsyncChannel<CodexVoiceEvent>({
      maxItems: 8,
      overflow: () => new Error("Voice stream stalled"),
    });

    const emit = (state: string, detail = "", sdp = "", voice = "") =>
      events.push(create(CodexVoiceEventSchema, { sessionId, state, sdp, detail, voice }));

    const stop = () => {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      events.close();
      worker.voiceWatches.delete(sessionId);

      if (worker.isOpen)
        void worker.write({ case: "codexVoice", value: { action: "stop", sessionId } }).catch(() => {});
    };

    const fail = (detail = unavailable) => {
      emit("error", detail);
      stop();
    };

    let connecting = true;
    let answered = false;
    const deadline = setTimeout(() => fail("Codex took too long to connect. Try again."), 45000);

    const discord =
      destination.discord &&
      new DiscordCall(destination.discord, request, {
        log: (line) => this.core[coreState].options.log?.("discord-voice: " + line),
        signal: lifetime.signal,
        fail,
        // Discord media starts its own timeout after the Codex peer connects.
        peerConnected: () => clearTimeout(deadline),
        ready: () => emit("ready"),
        context: (discordContext) => {
          if (lifetime.signal.aborted) return;

          try {
            worker.send({ case: "codexVoice", value: { sessionId, action: "discord_context", discordContext } });
          } catch {
            fail();
          }
        },
      });

    worker.voiceWatches.set(sessionId, (event) => {
      if (!event) return fail();

      if (event.state === "question_reply") return this.#reply(request.threadId, event);

      if (event.state === "error") {
        if (answered && event.detail === "sideband_timeout")
          return fail("The Codex voice service timed out. Try again in a moment.");

        return fail();
      }

      if (event.state === "closed") {
        emit("closed");

        return stop();
      }

      if (connecting && event.state === "connecting") {
        connecting = false;
        emit("connecting");

        if (request.botId && !discord)
          void this.core.bots
            .startVoice(request.botId, worker.workerId, sessionId, lifetime.signal)
            .catch(() => fail("Couldn’t start a voice call. Wait for the bot to finish and try again."));
      } else if (!connecting && !answered && event.state === "answer" && event.sdp && event.sdp.length <= 65536) {
        answered = true;

        if (discord) return discord.answer(event.sdp);

        if (destination.thread) this.#startQuestions(request.threadId, sessionId, lifetime.signal, worker);
        clearTimeout(deadline);
        emit("answer", "", event.sdp, event.voice === request.voice ? request.voice : "");
      }
    });
    let checking = false;

    const renew = async () => {
      if (checking || lifetime.signal.aborted) return;
      checking = true;

      try {
        const current = await this.#destination(request);

        if (lifetime.signal.aborted) return;

        if (
          this.core.link.connections.get(current.workerId) !== worker ||
          (destination.discord && !sameDiscordTarget(destination.discord, current.discord)) ||
          (destination.thread && !sameThread(destination.thread, current.thread))
        )
          return fail();
        worker.send({ case: "codexVoice", value: { sessionId, action: "heartbeat" } });

        if (!emit("heartbeat")) stop();
      } catch {
        fail();
      } finally {
        checking = false;
      }
    };

    const timer = detachDatabaseScope(() => setInterval(() => void renew(), 4000));
    signal.addEventListener("abort", stop, { once: true });

    try {
      const start = discord
        ? await discord.offer().catch(() => fail("The gateway couldn’t prepare audio for Codex. Try again."))
        : {
            action: "start",
            sdp: request.sdp,
            voice: request.voice,
            thread: destination.thread,
          };

      if (start && !lifetime.signal.aborted)
        worker.send({ case: "codexVoice", value: { sessionId, botId: request.botId, ...start } });
      yield* events;
    } finally {
      signal.removeEventListener("abort", stop);
      clearTimeout(deadline);
      clearInterval(timer);
      stop();
    }
  }
}
