/** Public imports for the API and gateway composition. Low-level callers import the leaves they use. */
export { BotsRuntime, type BotRuntimeOptions } from "./runtime.ts";

export type {
  BotActions,
  BotDatabaseRuntime,
  BotPlatformHost,
  BotServices,
  BotThreadAccess,
  WorkspacePlan,
} from "./ports.ts";

export { botPlatform, describeBotTool, prepareBotTool } from "./platform.ts";

export { replayBotPlatform } from "./platform-replay.ts";

export { botConfiguration } from "./store-views.ts";

export { pluginActivitySnapshot } from "./plugin-activity-snapshot.ts";

export { botMirrorCanResume } from "./view-cursor.ts";
