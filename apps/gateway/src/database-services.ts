import type { BotStore } from "./bots/store.ts";
import type { ConnectorStore } from "./connectors/store.ts";
import type { GitHubStore } from "./github/store.ts";
import type { MessengerStore } from "./messengers/store.ts";
import type { AttachmentStore } from "./store/attachments.ts";
import type { StoreHooks } from "./store/hooks.ts";
import type { StoreDatabase } from "./store/transaction.ts";
import type {
  AgentBusStore,
  BackgroundTaskStore,
  PrCheckWatchStore,
  ProcessWatchdogStore,
  GatewayStore,
  GoalStore,
  Ingest,
  InstanceStore,
  ModelStore,
  QueueStore,
  SettingsStore,
  SteerStore,
} from "./store/index.ts";

export type CoreServices =
  | GatewayStore
  | Ingest
  | AgentBusStore
  | SettingsStore
  | ModelStore
  | SteerStore
  | QueueStore
  | GoalStore
  | InstanceStore
  | AttachmentStore
  | BackgroundTaskStore
  | PrCheckWatchStore
  | ProcessWatchdogStore
  | BotStore
  | MessengerStore
  | ConnectorStore
  | GitHubStore
  | StoreHooks
  | StoreDatabase;
