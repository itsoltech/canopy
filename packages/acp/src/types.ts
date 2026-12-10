/** ACP data exposed to Canopy after version negotiation. */

/** JSON-RPC payload as sent or received; received values are read field by field before use. */
export type WireValue = string | number | boolean | null | readonly WireValue[] | WireObject;

export type WireObject = { readonly [key: string]: WireValue | undefined };

export type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "audio"; data: string; mimeType: string }
  | { type: "resource_link"; name: string; uri: string }
  | { type: "resource"; resource: { uri: string; text: string; mimeType?: string } };

export type McpServer =
  | { name: string; command: string; args: string[]; env: { name: string; value: string }[] }
  | { type: "http"; name: string; url: string; headers: { name: string; value: string }[] };

export interface InitializeResult {
  protocolVersion: number;
  agentInfo?: { name: string; version: string };
  agentCapabilities?: {
    loadSession?: boolean;
    sessionCapabilities?: { resume?: WireObject };
    promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean };
    mcpCapabilities?: { stdio?: boolean; http?: boolean; sse?: boolean };
    steering?: boolean;
  };
  authMethods?: { id: string; name: string; type?: string }[];
}

export interface SelectValue {
  value: string;
  name: string;
  description?: string;
}

interface SelectGroup {
  group: string;
  name: string;
  options: SelectValue[];
}

interface ConfigOptionInfo {
  id: string;
  name: string;
  category?: string;
}

export type ConfigOption = ConfigOptionInfo &
  (
    | { type: "select"; currentValue: string; options: (SelectValue | SelectGroup)[] }
    | { type: "boolean"; currentValue: boolean }
  );

export interface SessionConfig {
  configOptions?: ConfigOption[];
}

export interface SessionResult extends SessionConfig {
  sessionId: string;
  modes?: { currentModeId: string; availableModes: { id: string; name: string; description?: string }[] };
  models?: { currentModelId: string; availableModels: { modelId: string; name: string; description?: string }[] };
}

export type ReceivedContent = Content | { type: "unrecognized"; raw: WireObject };

export type ToolCallContent =
  | { type: "content"; content: ReceivedContent }
  | { type: "unrecognized"; raw: WireObject }
  | { type: "diff"; path: string; oldText?: string | null; newText: string }
  | {
      type: "diff";
      changes: { operation: string; path: string; oldPath?: string }[];
      patch?: { format: string; text: string } | null;
    }
  | { type: "terminal"; terminalId: string };

export type ToolCall = {
  toolCallId: string;
  title?: string;
  kind?: "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "switch_mode" | "other";
  status?: "pending" | "in_progress" | "paused" | "completed" | "failed" | "cancelled";
  rawInput?: unknown;
  rawOutput?: unknown;
  content?: ToolCallContent[];
  locations?: { path: string; line?: number }[];
};

export type SessionUpdate =
  | {
      sessionUpdate: "agent_message_chunk" | "agent_thought_chunk" | "user_message_chunk";
      messageId?: string;
      content: ReceivedContent;
    }
  | {
      sessionUpdate: "user_message" | "agent_message" | "agent_thought";
      messageId: string;
      content?: ReceivedContent[] | null;
    }
  | { sessionUpdate: "tool_call_content_chunk"; toolCallId: string; content: ToolCallContent }
  | ({ sessionUpdate: "tool_call" | "tool_call_update" } & ToolCall)
  | { sessionUpdate: "plan"; planId?: string; entries: { content: string; status: string; priority?: string }[] }
  | { sessionUpdate: "unrecognized"; raw: WireObject }
  | { sessionUpdate: "current_mode_update"; currentModeId: string }
  | { sessionUpdate: "config_option_update"; configOptions: ConfigOption[] }
  | { sessionUpdate: "available_commands_update"; availableCommands: unknown[] }
  | { sessionUpdate: "usage_update"; used: number; size: number; cost?: { amount: number; currency: string } };

export type PermissionRequest = {
  sessionId: string;
  title?: string;
  description?: string;
  subject?: WireObject;
  toolCall: ToolCall;
  options: { optionId: string; name: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" }[];
};

export type PermissionResult = { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } };

export interface ClientCallbacks {
  requestPermission?(request: PermissionRequest, signal: AbortSignal): Promise<PermissionResult>;
  readTextFile?(params: {
    sessionId: string;
    path: string;
    line?: number;
    limit?: number;
  }): Promise<{ content: string }>;
  writeTextFile?(params: { sessionId: string; path: string; content: string }): Promise<Record<string, never>>;
  /** Only advertise terminal when every terminal method is handled. */
  terminal?(method: string, params: WireValue | undefined, signal: AbortSignal): Promise<WireValue>;
}

export type SteerMode = "v2" | "extension" | "concurrent_prompt";

export type SteerResult =
  | { outcome: "accepted"; messageId?: string }
  | { outcome: "not_running"; reason: string }
  | { outcome: "rejected"; reason: string };

export type PromptEvent =
  | { type: "update"; update: SessionUpdate }
  | { type: "handoff"; stopReason: string; usage?: unknown }
  | { type: "steered"; steerId: string; messageId?: string }
  | { type: "complete"; stopReason: string; usage?: unknown };

export interface AcpOptions {
  executable: string;
  args: readonly string[];
  /** Provider display name for errors from the CLI process. */
  agentName?: string;
  /** Offer ACP v2 Preview; legacy CLI adapters default to v1. */
  preferV2?: boolean;
  /** Provider accepts a concurrent v1 session/prompt to steer an active turn (e.g. Antigravity). */
  concurrentPromptSteer?: boolean;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  callbacks?: ClientCallbacks;
  /** Observe a live tool call in wire order, before an independent MCP request can reach the client. */
  onToolCall?(sessionId: string, call: ToolCall): void;
  requestTimeoutMs?: number;
  /** Optional hard deadline for a single prompt turn. Omit to run until completion or cancellation. */
  promptTimeoutMs?: number;
  cancelTimeoutMs?: number;
  /** Additional values to redact in stderr and remote errors (endpoint and credentials). */
  secrets?: readonly string[];
  maxFrameBytes?: number;
  maxQueuedEvents?: number;
}
