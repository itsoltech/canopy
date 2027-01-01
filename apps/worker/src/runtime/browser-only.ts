import { existsSync } from "node:fs";
import type { ThreadSpec, UserInput } from "@canopy/contracts";
import { browserOnlySpec, browserTextOnly } from "@canopy/domain";
import { browserGroup, browserHome, browserThreadId } from "../providers/codex/browser-only.ts";
import type { HostContext } from "./host-context.ts";
import { CommandError } from "./host-types.ts";

export function browserUnavailable() {
  return new CommandError(
    "BROWSER_ONLY_UNAVAILABLE",
    "This browser-only session requires Codex, Canopy Browser and text input only.",
    true,
  );
}

/** Refuse a command stripped of its flag, even after a worker restart. */
export function requireNonBrowserThread(ctx: HostContext, threadId: string) {
  if (
    ctx.state.browserSessions.has(threadId) ||
    (browserThreadId(threadId) && existsSync(browserHome(ctx.state.options.dataDir, threadId)))
  )
    throw browserUnavailable();
}

export function requireBrowserBinding(ctx: HostContext, spec: ThreadSpec, input?: UserInput) {
  const { threadId } = spec;

  if (!spec.browserOnly) return requireNonBrowserThread(ctx, threadId);
  const previous = ctx.state.browserSessions.get(threadId);

  const profileId = spec.providerProfileId || "native";

  if (
    !browserThreadId(threadId) ||
    !browserOnlySpec(spec) ||
    (input && !browserTextOnly(input)) ||
    (previous && (previous.model !== spec.model || previous.profileId !== profileId)) ||
    (!previous &&
      ctx.state.threadInstances.has(threadId) &&
      ctx.state.threadInstances.get(threadId) !== "codex/" + browserGroup(threadId))
  )
    throw browserUnavailable();
}

export function threadGroup(ctx: HostContext, spec: ThreadSpec) {
  if (!spec.browserOnly) return ctx.ops.codexGroupOf(spec.providerProfileId);
  ctx.state.browserSessions.set(spec.threadId, {
    threadId: spec.threadId,
    model: spec.model,
    profileId: spec.providerProfileId || "native",
  });

  return browserGroup(spec.threadId);
}
