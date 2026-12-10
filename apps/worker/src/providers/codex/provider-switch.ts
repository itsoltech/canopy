import { codexSessionPath } from "./session-state.ts";
import type { ThreadSpec } from "@canopy/contracts";
import { Effect } from "effect";
import { openedSwitchRollout, switchRollout } from "./provider-rollout.ts";
import { verifySandboxResponse } from "./sandbox-profile.ts";
import { rememberCliHome } from "./thread-path.ts";
import { registerThread } from "./thread-registry.ts";
import { prepareThread, resumeInstructions, startThread } from "./thread-sessions.ts";
import { fail, type Entry, type CodexThreadContext } from "./thread-types.ts";

function holdPrepared(ctx: CodexThreadContext, spec: ThreadSpec, entry: Entry) {
  entry.pendingBinding = spec.providerBindingId;
  ctx.byCodex.delete(entry.codexId);
}

export function prepareCodexProvider(ctx: CodexThreadContext, spec: ThreadSpec, candidate: string) {
  return Effect.gen(function* () {
    const { params, profile, advisorPolicy } = yield* prepareThread(ctx, spec, "prepare provider");

    const protectedHistory =
      candidate &&
      (yield* ctx.journal
        .hasProjectSecretHistory(spec.threadId, candidate)
        .pipe(Effect.mapError(fail(spec.threadId, "project secret history"))));

    const recorded =
      candidate &&
      !protectedHistory &&
      (yield* codexSessionPath(ctx.journal, spec.threadId, candidate).pipe(
        Effect.mapError(fail(spec.threadId, "check history")),
      ));

    const lastTurn =
      recorded &&
      (yield* ctx.journal
        .lastNativeTurn(spec.threadId, "codex", candidate)
        .pipe(Effect.mapError(fail(spec.threadId, "check history"))));

    const home = ctx.options.launch.env["CODEX_HOME"];

    const source =
      recorded &&
      lastTurn &&
      home &&
      (yield* Effect.try(() =>
        switchRollout(
          recorded,
          candidate,
          home,
          params.modelProvider,
          Boolean(ctx.options.previousPrivateHome),
          lastTurn,
        ),
      ).pipe(Effect.orElseSucceed(() => undefined)));

    if (source && !source.path)
      yield* ctx.codex.request("thread/unarchive", { threadId: source.id }).pipe(Effect.ignore);

    // Reading goal state by ID does not resume a cold session. A drained or rate-limited native evaluator
    // must not wake on the target account while the gateway is still validating the switch.
    const dormant =
      source &&
      (source.path ||
        (yield* ctx.codex.request("thread/goal/get", { threadId: source.id }).pipe(
          Effect.map(({ goal }) => !goal || goal.status === "paused" || goal.status === "complete"),
          Effect.catch((error) => Effect.succeed(/goals feature is disabled/i.test(error.message))),
        )));

    if (source && dormant) {
      const restored = yield* ctx.codex
        .request("thread/resume", {
          ...params,
          threadId: source.id,
          ...(source.path && { path: source.path }),
          excludeTurns: true,
        })
        .pipe(
          Effect.catch((error) =>
            /no rollout found|cannot change this thread's model provider|failed to (?:load|read).*rollout|no longer configured/i.test(
              error.message,
            )
              ? Effect.succeed(undefined)
              : Effect.fail(fail(spec.threadId, "prepare provider")(error)),
          ),
        );

      if (restored) {
        const matches = yield* Effect.try(() => openedSwitchRollout(restored.thread.path, source.id, source.file)).pipe(
          Effect.orElseSucceed(() => false),
        );

        if (restored.modelProvider !== params.modelProvider || restored.thread.id !== source.id || !matches)
          return yield* fail(
            spec.threadId,
            "prepare provider",
          )({ message: "Codex opened a different session or provider." });
        yield* verifySandboxResponse(ctx, spec, profile, restored);
        yield* resumeInstructions(ctx, spec, restored.thread.id, params.developerInstructions);
        yield* rememberCliHome(ctx, spec, restored.thread.id);
        holdPrepared(ctx, spec, registerThread(ctx, spec, restored, profile, advisorPolicy));

        return { providerThreadId: restored.thread.id, resumed: true };
      }
    }

    const fresh = yield* startThread(ctx, spec, params, "prepare provider");

    if (fresh.modelProvider && fresh.modelProvider !== params.modelProvider)
      return yield* fail(spec.threadId, "prepare provider")({ message: "Codex opened a different model provider." });
    yield* verifySandboxResponse(ctx, spec, profile, fresh);
    holdPrepared(ctx, spec, registerThread(ctx, spec, fresh, profile, advisorPolicy));

    return { providerThreadId: fresh.thread.id, resumed: false };
  });
}
