import { create, equals } from "@bufbuild/protobuf";
import {
  CodexVoiceEventSchema,
  ThreadSpecSchema,
  type CodexVoiceEvent,
  type ThreadSpec,
  type ui,
} from "@canopy/contracts";
import { codexVoice } from "@canopy/domain/codex-voices";
import { CODEX_VOICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { detachDatabaseScope } from "../database-runner.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

interface Destination {
  workerId: string;
  thread?: ThreadSpec;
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
  readonly #active = new Set<string>();

  constructor(readonly core: GatewayCore) {}

  async #destination({ threadId, botId }: ui.WatchCodexVoiceRequest): Promise<Destination> {
    if (botId) return { workerId: await this.core.bots.voiceWorker(botId) };
    const { userId } = this.core[coreState].options;

    return coreRun(this.core, (store) =>
      store.thread(threadId).pipe(
        Effect.flatMap((row) => {
          if (row.owner_user_id !== userId || row.deleted_at)
            return Effect.fail(new ConnectError("Thread unavailable", Code.NotFound));

          if (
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

  async *watch(input: ui.WatchCodexVoiceRequest, signal: AbortSignal): AsyncIterable<CodexVoiceEvent> {
    const request = { ...input, threadId: input.threadId.toLowerCase(), botId: input.botId.toLowerCase() };
    const { botId, threadId, sdp, voice } = request;
    const key = threadId || botId;

    if (Boolean(botId) === Boolean(threadId) || !AGENT_WORKER_ID.test(key) || !validOffer(sdp))
      throw new ConnectError("Invalid voice request", Code.InvalidArgument);

    if (voice && !codexVoice(voice)) {
      yield create(CodexVoiceEventSchema, {
        state: "error",
        detail: "Codex doesn’t support this voice. Choose another voice and try again.",
      });

      return;
    }

    const destination = await this.#destination(request);
    const worker = this.core.link.connections.get(destination.workerId);

    if (signal.aborted) return;

    if (!worker?.isOpen || !worker.hello.capabilities.includes(CODEX_VOICE_CAPABILITY)) {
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
    }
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
    worker.voiceWatches.set(sessionId, (event) => {
      if (!event) return fail();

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

        if (request.botId)
          void this.core.bots
            .startVoice(request.botId, worker.workerId, sessionId, lifetime.signal)
            .catch(() => fail("Couldn’t start a voice call. Wait for the bot to finish and try again."));
      } else if (!connecting && !answered && event.state === "answer" && event.sdp && event.sdp.length <= 65536) {
        answered = true;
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
      worker.send({
        case: "codexVoice",
        value: {
          sessionId,
          action: "start",
          sdp: request.sdp,
          voice: request.voice,
          botId: request.botId,
          thread: destination.thread,
        },
      });
      yield* events;
    } finally {
      signal.removeEventListener("abort", stop);
      clearTimeout(deadline);
      clearInterval(timer);
      stop();
    }
  }
}
