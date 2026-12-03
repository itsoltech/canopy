import { Effect, Schema } from "effect";
import type { Journal } from "../../journal/index.ts";

type Store = Pick<Journal["Service"], "providerState">;

const path = { provider: "codex", key: "path", scope: ["threadId", "sessionId"] as const, codec: Schema.String };

const history = {
  provider: "codex",
  key: "history",
  scope: ["threadId", "sessionId"] as const,
  codec: Schema.Literal(1),
};

const cliHome = { provider: "codex", key: "cliHome", scope: ["sessionId"] as const, codec: Schema.String };

export const codexSessionPath = (j: Store, threadId: string, sessionId: string) =>
  j.providerState.get(path, [threadId, sessionId]);

export const hasCodexSessionHistory = (j: Store, threadId: string, sessionId: string) =>
  j.providerState.get(history, [threadId, sessionId]).pipe(Effect.map(Boolean));

/** Transfer adoption can prove history before the first turn on this worker. */
export const setCodexSessionHistory = (j: Store, threadId: string, sessionId: string, present: boolean) =>
  present
    ? j.providerState.set(history, [threadId, sessionId], 1)
    : j.providerState.remove(history, [threadId, sessionId]);

export const codexCliHome = (j: Store, sessionId: string) => j.providerState.get(cliHome, [sessionId]);

export const rememberCodexCliHome = (j: Store, sessionId: string, home: string) =>
  j.providerState.bind(cliHome, [sessionId], home).pipe(Effect.asVoid);

export const forgetCodexCliHome = (j: Store, sessionId: string, home: string) =>
  j.providerState.remove(cliHome, [sessionId], home);
