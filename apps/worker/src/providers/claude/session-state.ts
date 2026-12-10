import { Effect, Schema } from "effect";
import { JournalError, type Journal } from "../../journal/index.ts";

type Store = Pick<Journal["Service"], "providerState">;

const threadHome = { provider: "claude", key: "threadHome", scope: ["threadId"] as const, codec: Schema.String };

const nativeHome = {
  provider: "claude",
  key: "nativeHome",
  scope: ["threadId", "sessionId"] as const,
  codec: Schema.String,
};

const importHome = {
  provider: "claude",
  key: "importHome",
  scope: ["profileId", "sessionId"] as const,
  codec: Schema.String,
};

const history = {
  provider: "claude",
  key: "history",
  scope: ["threadId", "sessionId"] as const,
  codec: Schema.BooleanFromBit,
};

export const claudeSessionHome = (j: Store, threadId: string, sessionId = "") =>
  j.providerState
    .get(nativeHome, [threadId, sessionId])
    .pipe(
      Effect.flatMap((home) =>
        home === undefined ? j.providerState.get(threadHome, [threadId]) : Effect.succeed(home),
      ),
    );

export const bindClaudeSessionHome = (j: Store, threadId: string, proposed: string) =>
  j.providerState.bind(threadHome, [threadId], proposed);

export const bindClaudeNativeHome = (j: Store, threadId: string, sessionId: string, home: string) =>
  j.providerState.bind(nativeHome, [threadId, sessionId], home).pipe(
    Effect.flatMap((bound) =>
      bound === home
        ? Effect.void
        : Effect.fail(
            new JournalError({
              operation: "bindClaudeNativeHome",
              cause: new Error("Claude session already has a different storage home."),
            }),
          ),
    ),
  );

export const isClaudeSessionHomeBound = (j: Store, path: string) =>
  Effect.gen(function* () {
    for (const key of [threadHome, importHome, nativeHome]) if (yield* j.providerState.hasValue(key, path)) return true;

    return false;
  });

export const hasClaudeSessionHistory = (j: Store, threadId: string, sessionId: string) =>
  j.providerState.get(history, [threadId, sessionId]);

/** An explicit empty session can acquire history, and a later empty observation cannot erase it. */
export const rememberClaudeSession = (j: Store, threadId: string, sessionId: string, empty = false) =>
  empty
    ? j.providerState.bind(history, [threadId, sessionId], false).pipe(Effect.asVoid)
    : j.providerState.set(history, [threadId, sessionId], true);

export const claudeImportedSessionHome = (j: Store, profileId: string, sessionId: string) =>
  j.providerState.get(importHome, [profileId || "native", sessionId]);

export const bindClaudeImportedSessionHome = (j: Store, profileId: string, sessionId: string, home: string) =>
  j.providerState.bind(importHome, [profileId || "native", sessionId], home);
