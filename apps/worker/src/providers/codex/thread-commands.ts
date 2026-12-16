import { browserOnlySpec, browserTextOnly } from "@canopy/domain";
import type { ThreadSpec } from "@canopy/contracts";
import { Effect } from "effect";
import { verifyBrowserConfig } from "./browser-isolation.ts";
import { threadLifecycle } from "../thread-lifecycle.ts";
import { CodexThreadError, type CodexThreadContext } from "./thread-types.ts";
import type { threadSessions } from "./thread-sessions.ts";
import type { threadTurnSettings } from "./thread-catalog.ts";
import type { CodexThreads } from "./threads.ts";
import { threadTurns, threadGoals } from "./thread-turns.ts";
import { unloadCodexThread } from "./thread-unload.ts";

export function codexThreadCommands(
  ctx: CodexThreadContext,
  sessions: ReturnType<typeof threadSessions>,
  turnSettings: ReturnType<typeof threadTurnSettings>,
): Pick<
  CodexThreads["Service"],
  "create" | "rewind" | "startTurn" | "interrupt" | "steer" | "setGoal" | "stopTask" | "unload"
> {
  const lifecycle = threadLifecycle(
    (threadId) => new CodexThreadError({ threadId, operation: "unload", message: "The thread is being unloaded" }),
  );

  const turns = threadTurns(ctx, sessions.ensureLoaded, turnSettings, sessions.reconfigure);
  const goals = threadGoals(ctx, sessions.ensureLoaded);

  const browser = ctx.options.browser;

  const verify = browser ? verifyBrowserConfig(ctx, browser) : Effect.void;

  const accepts = (spec: ThreadSpec) =>
    browser
      ? spec.threadId === browser.threadId &&
        spec.model === browser.model &&
        (spec.providerProfileId || "native") === browser.profileId &&
        browserOnlySpec(spec)
      : !spec.browserOnly;

  const unavailable = (threadId: string) =>
    Effect.fail(
      new CodexThreadError({
        threadId,
        operation: "browser-only",
        message: "This operation is unavailable in a browser-only session.",
      }),
    );

  return {
    create: (spec, fork) =>
      !accepts(spec) || (browser && fork)
        ? unavailable(spec.threadId)
        : lifecycle.run(spec.threadId, () => verify.pipe(Effect.andThen(sessions.create(spec, fork)))),
    rewind: (request) =>
      browser || request.thread?.browserOnly
        ? unavailable(request.thread?.threadId ?? "")
        : lifecycle.run(request.thread?.threadId ?? "", () => sessions.rewind(request)),
    ...turns,
    startTurn: (spec, turnId, input, settings) =>
      !accepts(spec) || (browser && (!browserTextOnly(input) || (settings?.model && settings.model !== spec.model)))
        ? unavailable(spec.threadId)
        : lifecycle.run(spec.threadId, (current) =>
            verify.pipe(
              Effect.andThen(
                turns.startTurn(spec, turnId, input, {
                  model: settings?.model ?? "",
                  effort: settings?.effort ?? "",
                  ...settings,
                  canSubmit: () => current() && settings?.canSubmit?.() !== false,
                }),
              ),
            ),
          ),
    unload: (threadId) => lifecycle.unload(threadId, unloadCodexThread(ctx, threadId)),
    ...goals,
    setGoal: (spec, directive, objective, tokenBudget, restore) =>
      browser || spec.browserOnly
        ? unavailable(spec.threadId)
        : lifecycle.run(spec.threadId, () => goals.setGoal(spec, directive, objective, tokenBudget, restore)),
  };
}
