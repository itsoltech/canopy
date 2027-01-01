import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { botStarterCatalog, type BotStarter } from "@canopy/client-state/discovery/bot-starters";
import { defaultAppearance } from "@canopy/ui/mascot";

export const { botStarters, botStarter } = botStarterCatalog(defaultAppearance);

export type { BotStarter };

export function starterConfiguration(starter: BotStarter, instructions: string = starter.instructions) {
  return create(bots.BotConfigurationSchema, {
    shape: starter.shape,
    color: starter.color,
    instructions,
    providerInstance: "native",
    approvalPolicy: "safe",
    threadPermission: "user_default",
  });
}

export function accountSection(starter: BotStarter) {
  return starter.slug === "code" ? "github" : "connectors";
}
