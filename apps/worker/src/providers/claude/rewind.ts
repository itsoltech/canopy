import { claudeRewindBoundary } from "./rewind-boundary.ts";
import { bindClaudeNativeHome, rememberClaudeSession } from "./session-state.ts";
import { forkSession, getSessionInfo } from "@anthropic-ai/claude-agent-sdk";
import type { RewindThread } from "@canopy/contracts";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { ThreadRewindResultSchema } from "@canopy/contracts";
import { Effect } from "effect";
import { fail, type ClaudeThreadContext } from "./thread-types.ts";
import type { claudeRuntime } from "./session-runtime.ts";
import { rewindClaudeFiles } from "./rewind-files.ts";
import { claudeQueryConfiguration } from "./query-configuration.ts";

export function claudeRewind(ctx: ClaudeThreadContext, runtime: ReturnType<typeof claudeRuntime>) {
  return Effect.fn("ClaudeThreads.rewind")(function* (request: RewindThread) {
    const spec = request.thread;

    if (!spec) throw new Error("thread spec missing");
    const profile = ctx.options.profile(spec.providerProfileId);

    if (!profile) throw new Error("provider instance unavailable");

    return yield* Effect.tryPromise({
      catch: fail(spec.threadId, "rewind"),
      try: async (): Promise<MessageInitShape<typeof ThreadRewindResultSchema>> => {
        const instance = await runtime.sessionRuntime(profile, spec);
        const session = ctx.sessions.get(spec.threadId);

        if (session?.turn && !request.preview) throw new Error("Stop the running turn before editing.");

        if (
          request.beforeProviderTurnRef &&
          (request.restoreFiles ||
            request.empty ||
            request.restoreProviderThreadId ||
            request.afterProviderTurnRef ||
            (session && session.sessionId !== request.sourceProviderThreadId))
        )
          throw new Error("The rewind point is unavailable. Choose an earlier message.");

        if (request.preview && request.beforeProviderTurnRef) {
          await runtime.inHome(instance.home, () => claudeRewindBoundary(ctx.journal, spec, request));

          return {};
        }

        if (!request.preview && session) {
          session.closing = true;
          session.abort.abort();
          session.query.close();
          await session.done;
          ctx.sessions.delete(spec.threadId);
        }

        let files: MessageInitShape<typeof ThreadRewindResultSchema> = {};

        if (request.checkpointId && (request.preview || request.restoreFiles)) {
          const configuration = await claudeQueryConfiguration(instance, spec.cwd, spec.scratch, ctx.options.baseEnv, {
            ...runtime.queryRuntime(profile, instance),
            cwd: spec.cwd,
          });

          const result = await (async () => {
            try {
              return await rewindClaudeFiles(request, configuration.options);
            } finally {
              await configuration.close();
            }
          })();

          files = {
            filesAvailable: result.canRewind,
            files: result.filesChanged ?? [],
            filesDetail: result.error ?? "",
          };

          if (request.restoreFiles && (!result.canRewind || result.skippedLinks))
            throw new Error("Some files could not be restored. Review the files, then retry with conversation only.");
        }

        if (request.preview) return files;

        if (request.restoreProviderThreadId) {
          const original = await runtime.inHome(instance.home, () => getSessionInfo(request.restoreProviderThreadId));

          if (!original) throw new Error("The original agent session is unavailable. The rewind remains in place.");

          return { providerThreadId: request.restoreProviderThreadId };
        }

        if (request.empty) {
          const sessionId = Bun.randomUUIDv7();
          await Effect.runPromise(bindClaudeNativeHome(ctx.journal, spec.threadId, sessionId, instance.home));
          await Effect.runPromise(rememberClaudeSession(ctx.journal, spec.threadId, sessionId, true));

          return { ...files, providerThreadId: sessionId };
        }

        const fork = await runtime.inHome(instance.home, async () => {
          const upToMessageId = await claudeRewindBoundary(ctx.journal, spec, request);

          return forkSession(request.sourceProviderThreadId, { upToMessageId });
        });

        await Effect.runPromise(bindClaudeNativeHome(ctx.journal, spec.threadId, fork.sessionId, instance.home));
        await Effect.runPromise(rememberClaudeSession(ctx.journal, spec.threadId, fork.sessionId));

        return { ...files, providerThreadId: fork.sessionId };
      },
    });
  });
}
