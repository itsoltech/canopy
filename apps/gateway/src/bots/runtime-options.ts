import type { bots, ui, RunAgentTool, AgentToolOutput } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import type { ConnectorsRuntime } from "../connectors/runtime.ts";
import type { BotDatabaseRuntime } from "./ports.ts";
import type {
  BotModel,
  BotSteerDelivery,
  BotTurn,
  PreparedBotTool,
  StoredCall,
  ToolResult,
  ToolSpec,
} from "./types.ts";

export interface BotRuntimeOptions {
  runtime: BotDatabaseRuntime;
  userId: string;
  connectors: ConnectorsRuntime;
  model?: BotModel;
  harness?: BotModel;
  voiceWorker?: (config: bots.BotConfiguration, discord: boolean) => Promise<string>;
  deliverInterrupt?: (workerId: string) => Promise<void>;
  deliverSteer?: (input: BotSteerDelivery) => Promise<boolean>;
  settingsChanged?: (settings: ui.UserSettings) => void;
  now?: () => Date;
  platform: (turn: BotTurn, call: StoredCall) => Promise<ToolResult>;
  replayPlatform?: (turn: BotTurn, call: StoredCall) => Promise<ToolResult>;
  runAutomation?: (
    workerId: string,
    operation: RunAgentTool,
    signal: AbortSignal | undefined,
    revision: string,
  ) => Promise<AgentToolOutput>;
  describeTool?: (tool: ToolSpec, args: JsonObject) => Promise<string>;
  /** Validates a call before an approval card exists; returns the card's wording when the tool has its own. */
  prepareTool?: (turn: BotTurn, call: StoredCall) => Promise<PreparedBotTool | undefined>;
  log?: (message: string) => void;
  draining?: () => boolean;
  roomsTick?: () => Promise<void>;
  finishChecks?: { tick(signal: AbortSignal): void; drain(): Promise<void> };
  linkedTick?: () => Promise<void>;
  answerThreadApproval?: (
    request: bots.AnswerBotApprovalRequest,
    owner?: string,
  ) => Promise<bots.BotApproval | undefined>;
  linkedThreadControls?: (botId: string) => Promise<bots.ListThreadApprovalsResponse>;
}
