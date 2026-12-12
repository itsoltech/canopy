import type { RunBotTurn, ProviderUsageSnapshot } from "@canopy/contracts";
import type { ThreadEventInit, TurnHarness } from "../journal/index.ts";
import type { ResolvedProfile } from "../providers/profiles.ts";
import type { VoiceCall } from "../runtime/voice-call.ts";
import type { CodexBotAuthRoute } from "../providers/codex/bot-auth-route.ts";
import type { CodexBotLogin, CodexBotLoginScope } from "../providers/codex/profile-auth.ts";
import type { BotSession } from "./session.ts";
import type { BotMedia } from "./media.ts";
import type { BotContent } from "./images.ts";
import type { BotSteering } from "./steering.ts";
import type { OpenAiPricingCatalog, XaiPricingCatalog } from "../providers/pricing/model-catalog.ts";

/** Stable harness code only; provider payloads and stderr never enter gateway-visible reasons. */
export class BotHarnessFailure extends Error {
  constructor(
    readonly code: string,
    message = "Bot harness could not finish this turn",
  ) {
    super(message);
  }
}

export interface BotHarnessContext {
  pricing?: OpenAiPricingCatalog;
  xaiPricing?: XaiPricingCatalog;
  steering?: BotSteering;
  voice?: VoiceCall;
  onUsage?: ((snapshot: ProviderUsageSnapshot) => void) | undefined;
  usageSnapshot?: ProviderUsageSnapshot | undefined;
  input: RunBotTurn;
  session: BotSession;
  profile: ResolvedProfile;
  codexLogin?: (destination: CodexBotAuthRoute, scope?: CodexBotLoginScope) => Promise<CodexBotLogin>;
  executable: string;
  signal: AbortSignal;
  clientVersion: string;
  media?: BotMedia;
  mcp: { url: string; headers: Record<string, string> };
  record(event: ThreadEventInit): Promise<void>;
  noteHarness(harness: TurnHarness): Promise<void>;
  content(resumed: boolean): Promise<BotContent>;
}
