import { botStarterCatalog } from "@canopy/client-state/discovery/bot-starters";
import { defaultAppearance } from "../mascot.ts";

export const { botStarters, botStarter } = botStarterCatalog(defaultAppearance);

export { starterName, type BotStarter } from "@canopy/client-state/discovery/bot-starters";
