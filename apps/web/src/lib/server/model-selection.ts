import { Schema } from "effect";
import { Provider } from "@canopy/contracts";

export const ModelSelection = Schema.Struct({
  provider: Schema.Literals([Provider.CLAUDE, Provider.CODEX, Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP]),
  providerProfileId: Schema.String.check(Schema.isMaxLength(200)),
  model: Schema.String.check(Schema.isMaxLength(200)),
  effort: Schema.String.check(Schema.isMaxLength(40)),
  serviceTier: Schema.String.check(Schema.isMaxLength(100)),
});
