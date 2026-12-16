import { getSessionMessages } from "@anthropic-ai/claude-agent-sdk";
import type { RewindThread, ThreadSpec } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import { parseLine, tailLines, type SourceFile } from "../../import/read.ts";
import type { Journal } from "../../journal/index.ts";
import { jsonString } from "../json.ts";

const boundary = {
  provider: "claude",
  key: "beforeInput",
  scope: ["threadId", "sessionId", "turnId"] as const,
  clearOnTransfer: true,
  codec: Schema.String,
};

/** Stop can beat the SDK's transcript write. Pin the last native message before publishing
 * turnStarted when the prior turn ended without a reference. Never persist message content. */
export function rememberClaudeBoundary(
  journal: Journal["Service"],
  threadId: string,
  sessionId: string,
  turnId: string,
  file: SourceFile,
  offset: number,
) {
  return Effect.gen(function* () {
    const last = yield* journal.lastNativeTurn(threadId, "claude", sessionId);

    if (last) return;

    const entry = yield* Effect.try(() =>
      tailLines(file, 1024 * 1024, offset)
        .map(parseLine)
        .findLast((row) => row?.["type"] === "assistant" || row?.["type"] === "user"),
    );

    const uuid = jsonString(entry?.["uuid"]);

    if (uuid && uuid !== turnId && !entry?.["isSidechain"] && entry?.["sessionId"] === sessionId)
      yield* journal.providerState.bind(boundary, [threadId, sessionId, turnId], uuid);
  });
}

/** Run in the session's bound home, again after closing the query on commit. The submitted user UUID is
 * Canopy's turn ID. It differs from the last assistant UUID in turnFinished. */
export async function claudeRewindBoundary(journal: Journal["Service"], spec: ThreadSpec, request: RewindThread) {
  const sessionId = request.sourceProviderThreadId;
  const target = request.beforeProviderTurnRef;
  const unavailable = new Error("The rewind point is unavailable. Choose an earlier message.");

  if (!sessionId) throw unavailable;

  if (!target && request.afterProviderTurnRef) return request.afterProviderTurnRef;

  if (!target || target !== request.checkpointId || sessionId !== spec.providerThreadId) throw unavailable;

  const saved = await Effect.runPromise(journal.providerState.get(boundary, [spec.threadId, sessionId, target]));
  const messages = await getSessionMessages(sessionId);
  const index = messages.findIndex((message) => message.uuid === target);

  if (index >= 0) {
    const previous = messages[index - 1];

    if (
      messages[index]?.type !== "user" ||
      !previous?.uuid ||
      (saved && saved !== previous.uuid) ||
      messages.findLastIndex((message) => message.uuid === target) !== index
    )
      throw unavailable;

    return previous.uuid;
  }

  if (!saved || messages.at(-1)?.uuid !== saved) throw unavailable;

  return saved;
}
