import { supportsCodexVoiceSelection, type CodexVoice } from "@canopy/domain/codex-voices";
import { Deferred, Effect, Queue, Stream } from "effect";
import type { CodexAppServer } from "../providers/codex/app-server.ts";

interface VoiceOptions {
  prompt?: string;
  discordContext?: Queue.Dequeue<string>;
  onTranscript?: (role: string, text: string) => Promise<void>;
}

// Realtime notifications only identify the native thread. Never attach a
// new listener to an unconfirmed prior call in the same app-server.
const unsettled = new WeakMap<CodexAppServer["Service"], Set<string>>();
const unavailable = () => new Error("Codex voice mode is unavailable.");

export function codexVoiceVersion(server: CodexAppServer["Service"]) {
  return /^[^\s/]+\/(\d+\.\d+\.\d+)(?:\s|$)/u.exec(server.userAgent)?.[1];
}

// Realtime V3 maps appendText to session.context.append without requesting speech.
function relayContext(
  server: CodexAppServer["Service"],
  threadId: string,
  context: Queue.Dequeue<string>,
  answered: Deferred.Deferred<void>,
) {
  const append = Queue.take(context).pipe(
    Effect.flatMap((text) =>
      server.request("thread/realtime/appendText", { threadId, role: "user", text }).pipe(Effect.timeout("5 seconds")),
    ),
  );

  return Deferred.await(answered).pipe(
    Effect.timeout("30 seconds"),
    Effect.andThen(Effect.forever(append)),
    Effect.mapError(unavailable),
  );
}

/** The WebRTC peer owns media. No realtime notification belongs in the raw thread journal. */
export class VoiceCall {
  readonly #end = new AbortController();
  readonly signal = this.#end.signal;
  readonly #stopped = Promise.withResolvers<void>();
  #answered = false;
  #failure?: "sideband_timeout";

  constructor(
    readonly id: string,
    readonly offer: string,
    readonly send: (state: string, sdp?: string, voice?: CodexVoice, detail?: "sideband_timeout") => void,
    readonly release: () => void,
    readonly voice?: CodexVoice,
  ) {}

  close(failed = false) {
    if (this.signal.aborted) return;
    this.#end.abort();
    this.#stopped.resolve();
    this.release();

    if (failed || !this.#answered) this.send("error", undefined, undefined, this.#failure);
    else this.send("closed");
  }

  run(server: CodexAppServer["Service"], threadId: string, options: VoiceOptions = {}) {
    return Effect.gen({ self: this }, function* () {
      // Older versions can ignore includeStartupContext and attach unrelated local sessions.
      const version = codexVoiceVersion(server);

      if (!version || !Bun.semver.satisfies(version, ">=0.164.0")) return yield* Effect.fail(unavailable());

      if (this.signal.aborted) return;

      if (unsettled.get(server)?.has(threadId)) return yield* Effect.fail(unavailable());
      const voice = supportsCodexVoiceSelection(version) ? this.voice : undefined;
      let rejected = false;
      const done = yield* Deferred.make<void, Error>();
      const closed = yield* Deferred.make<void>();
      const answered = yield* Deferred.make<void>();
      const fail = Deferred.fail(done, unavailable());
      yield* Effect.forkScoped(server.exited.pipe(Effect.andThen(fail)));
      yield* Effect.forkScoped(
        server.notifications.pipe(
          Stream.runForEach((event) => {
            if (!event.params || !("threadId" in event.params) || event.params.threadId !== threadId)
              return Effect.void;

            switch (event.method) {
              case "thread/realtime/sdp":
                if (this.signal.aborted || this.#answered) return Effect.void;
                this.#answered = true;
                this.send("answer", event.params.sdp, voice);

                return Deferred.succeed(answered, undefined);
              case "thread/realtime/transcript/done": {
                const { role, text } = event.params;
                const record = options.onTranscript;

                return record
                  ? Effect.tryPromise({ try: () => record(role, text), catch: unavailable }).pipe(
                      Effect.catch(() => fail),
                      Effect.asVoid,
                    )
                  : Effect.void;
              }

              case "thread/realtime/closed":
                return Deferred.succeed(closed, undefined).pipe(
                  Effect.andThen(
                    event.params.reason === "error" || event.params.reason === "history_recovery_required"
                      ? fail
                      : Deferred.succeed(done, undefined),
                  ),
                );
              case "thread/realtime/error":
                // Codex exposes the WebSocket status only in prose. Never forward provider text.
                if (
                  this.#answered &&
                  /^unexpected status 504 Gateway Timeout: realtime websocket handshake failed\b/iu.test(
                    event.params.message,
                  )
                )
                  this.#failure = "sideband_timeout";

                return fail;
              case "thread/closed":
                return fail;
              default:
                return Effect.void;
            }
          }),
        ),
        { startImmediately: true },
      );

      const start = server
        .request("thread/realtime/start", {
          threadId,
          voiceSessionId: this.id,
          // WebRTC defaults to V1. Only Realtime V3 sends OpenAI-Alpha: quicksilver=v2.
          version: "v3",
          ...(voice && { voice }),
          outputModality: "audio",
          transport: { type: "webrtc", sdp: this.offer },
          includeStartupContext: false,
          flushTranscriptTailOnSessionEnd: !options.discordContext,
          prompt:
            options.prompt ??
            "Speak in the user's language. Delegate requests for work, repository information and prior conversation to the Codex agent in this thread. Wait for its result before reporting success. Never read credentials aloud.",
        })
        .pipe(
          Effect.tapError((e) =>
            Effect.sync(() => {
              rejected = e.code !== undefined;
            }),
          ),
          Effect.timeout("30 seconds"),
          Effect.mapError(unavailable),
          Effect.andThen(
            options.discordContext
              ? Effect.raceFirst(Deferred.await(done), relayContext(server, threadId, options.discordContext, answered))
              : Deferred.await(done),
          ),
        );

      yield* Effect.raceFirst(
        start,
        Effect.promise(() => this.#stopped.promise),
      ).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            if (rejected || (yield* Deferred.isDone(closed))) return;
            yield* server.request("thread/realtime/stop", { threadId });
            // Codex persists the transcript tail before it emits closed.
            yield* Deferred.await(closed);
          }).pipe(
            Effect.timeout("4 seconds"),
            Effect.catch(() =>
              Effect.sync(() => {
                const blocked = unsettled.get(server) ?? new Set<string>();
                blocked.add(threadId);
                unsettled.set(server, blocked);
              }),
            ),
          ),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.tapError(() => Effect.sync(() => this.close(true))),
    );
  }
}
