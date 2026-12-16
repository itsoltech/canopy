import { NoticeLevel } from "@canopy/contracts";
import type { BotHarnessContext } from "./types.ts";

/** Only a verified login may rebuild a deliberately retired cache. A failed provider resume still stops. */
export function missingVaultSession(ctx: BotHarnessContext, resumedId: string | undefined) {
  const session = ctx.input.sharedSession;

  if (session?.browserReport && !ctx.input.tools.length) return false;

  if (ctx.session.rebuildLogin && !resumedId && !ctx.session.id) return false;

  return !!session?.withheldTools.length && (!resumedId || resumedId !== ctx.session.id);
}

/** Record only the decision confirmed by the provider. A rejected resume RPC is not a resumed session. */
export function recordBotSession(
  ctx: BotHarnessContext,
  provider: "claude" | "codex" | "grok",
  resumed: boolean,
  unavailable: "transcript_missing" | "resume_unsupported" = "transcript_missing",
) {
  const reason = ctx.session.reason === "compatible" && !resumed ? unavailable : ctx.session.reason;
  const mode = resumed ? "resumed" : reason === "no_prior_context" ? "new" : "rebuilt";

  return ctx.record({
    body: {
      case: "notice",
      value: {
        code: "bot_session",
        level: NoticeLevel.INFO,
        dataJson: JSON.stringify({ provider, mode, reason }),
      },
    },
  });
}
